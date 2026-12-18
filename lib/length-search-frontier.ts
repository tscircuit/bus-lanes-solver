import type { Point } from "./types"

export interface LengthSearchLabel {
  node: number
  cost: number
  travelled: number
  priority: number
  sequence: number
  parent?: LengthSearchLabel
  rootPath?: Point[]
  active: boolean
}

/** A length-limited shortest path has two resources: congestion cost and copper
 * length. Neither a cheaper longer prefix nor a shorter more expensive prefix
 * dominates the other. Keep immutable predecessors for every surviving label. */
export class LengthSearchFrontier {
  // Labels by search node. Node ids are dense grid indexes, so an array
  // avoids hashing millions of keys; touched lists the slots to reset.
  private labels: (LengthSearchLabel[] | undefined)[] = []
  private touched: number[] = []
  // Binary heap with its ordering keys stored by slot. Labels are ordered by
  // (priority, -cost, sequence); sequence is unique, so the order is total and
  // the pop order does not depend on the heap layout.
  private heapLabels: LengthSearchLabel[] = []
  private heapPriority = new Float64Array(1024)
  private heapCost = new Float64Array(1024)
  private heapSequence = new Float64Array(1024)
  private size = 0
  private sequence = 0
  get length() {
    return this.size
  }
  clear() {
    for (const node of this.touched) this.labels[node] = undefined
    this.touched.length = 0
    this.heapLabels.length = 0
    this.size = 0
    this.sequence = 0
  }
  dominated(node: number, cost: number, travelled: number) {
    const labels = this.labels[node]
    if (labels)
      for (const label of labels)
        if (label.cost <= cost + 1e-10 && label.travelled <= travelled + 1e-10)
          return true
    return false
  }
  add(
    node: number,
    cost: number,
    travelled: number,
    heuristic: number,
    parent?: LengthSearchLabel,
    rootPath?: Point[],
  ) {
    while (this.labels.length <= node) this.labels.push(undefined)
    const previous = this.labels[node]
    let retained: LengthSearchLabel[]
    if (previous) {
      for (const label of previous)
        if (label.cost <= cost + 1e-10 && label.travelled <= travelled + 1e-10)
          return
      let count = 0
      for (const label of previous) {
        if (cost <= label.cost + 1e-10 && travelled <= label.travelled + 1e-10)
          label.active = false
        else previous[count++] = label
      }
      previous.length = count
      retained = previous
    } else {
      retained = []
      this.labels[node] = retained
      this.touched.push(node)
    }
    const priority = cost + heuristic,
      sequence = this.sequence++
    const label: LengthSearchLabel = {
      node,
      cost,
      travelled,
      priority,
      sequence,
      parent,
      rootPath,
      active: true,
    }
    retained.push(label)
    if (this.size === this.heapPriority.length) this.grow()
    const priorities = this.heapPriority,
      costs = this.heapCost,
      sequences = this.heapSequence,
      labels = this.heapLabels
    let i = this.size++
    while (i > 0) {
      const up = (i - 1) >> 1
      const p = priorities[up]
      if (
        !(
          priority < p ||
          (priority === p &&
            (cost > costs[up] ||
              (cost === costs[up] && sequence < sequences[up])))
        )
      )
        break
      priorities[i] = p
      costs[i] = costs[up]
      sequences[i] = sequences[up]
      labels[i] = labels[up]
      i = up
    }
    priorities[i] = priority
    costs[i] = cost
    sequences[i] = sequence
    labels[i] = label
  }
  private grow() {
    const capacity = this.heapPriority.length * 2
    const priority = new Float64Array(capacity),
      cost = new Float64Array(capacity),
      sequence = new Float64Array(capacity)
    priority.set(this.heapPriority)
    cost.set(this.heapCost)
    sequence.set(this.heapSequence)
    this.heapPriority = priority
    this.heapCost = cost
    this.heapSequence = sequence
  }
  pop(): LengthSearchLabel | undefined {
    const priorities = this.heapPriority,
      costs = this.heapCost,
      sequences = this.heapSequence,
      labels = this.heapLabels
    while (this.size) {
      const result = labels[0]
      const last = --this.size
      if (last) {
        const priority = priorities[last],
          cost = costs[last],
          sequence = sequences[last],
          label = labels[last]
        let i = 0
        while (2 * i + 1 < last) {
          let next = 2 * i + 1
          const right = next + 1
          if (
            right < last &&
            (priorities[right] < priorities[next] ||
              (priorities[right] === priorities[next] &&
                (costs[right] > costs[next] ||
                  (costs[right] === costs[next] &&
                    sequences[right] < sequences[next]))))
          )
            next = right
          if (
            !(
              priorities[next] < priority ||
              (priorities[next] === priority &&
                (costs[next] > cost ||
                  (costs[next] === cost && sequences[next] < sequence)))
            )
          )
            break
          priorities[i] = priorities[next]
          costs[i] = costs[next]
          sequences[i] = sequences[next]
          labels[i] = labels[next]
          i = next
        }
        priorities[i] = priority
        costs[i] = cost
        sequences[i] = sequence
        labels[i] = label
      }
      labels[last] = undefined!
      if (result.active) return result
    }
  }
}
