/** The message `@tscircuit/fanout-solver` throws when the local dogbones of
 * a group have no collision-free assignment. */
const NO_LOCAL_DOGBONE_ASSIGNMENT = "No collision-free local dogbone assignment"

/** Whether an error says the local dogbones had no collision-free
 * assignment, the one dogbone failure that has another way to go on. */
export function isNoLocalDogboneAssignment(error: unknown): boolean {
  return (
    error instanceof Error && error.message === NO_LOCAL_DOGBONE_ASSIGNMENT
  )
}
