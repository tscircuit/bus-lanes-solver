export function getSurfaceGoalDistances({
  columns,
  rows,
  step,
  goals,
}: {
  columns: number
  rows: number
  step: number
  goals: Iterable<number>
}): Float64Array {
  const distances = new Float64Array(columns * rows).fill(Infinity)
  for (const cell of goals) distances[cell] = 0
  const diagonal = step * Math.SQRT2
  for (let cell = 0; cell < distances.length; cell++) {
    const x = cell % columns
    let value = distances[cell]
    if (x > 0) value = Math.min(value, distances[cell - 1] + step)
    if (cell >= columns) {
      value = Math.min(value, distances[cell - columns] + step)
      if (x > 0)
        value = Math.min(value, distances[cell - columns - 1] + diagonal)
      if (x + 1 < columns)
        value = Math.min(value, distances[cell - columns + 1] + diagonal)
    }
    distances[cell] = value
  }
  for (let cell = distances.length - 1; cell >= 0; cell--) {
    const x = cell % columns
    let value = distances[cell]
    if (x + 1 < columns) value = Math.min(value, distances[cell + 1] + step)
    if (cell + columns < distances.length) {
      value = Math.min(value, distances[cell + columns] + step)
      if (x > 0)
        value = Math.min(value, distances[cell + columns - 1] + diagonal)
      if (x + 1 < columns)
        value = Math.min(value, distances[cell + columns + 1] + diagonal)
    }
    distances[cell] = value
  }
  return distances
}
