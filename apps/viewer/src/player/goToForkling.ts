/**
 * "Take me to <name>" (spec v5 8.1): the player registers the function that moves the visitor beside the forkling, and the top bar calls
 * it. Nothing is registered until the player exists, and a world without `dayOne` never registers it.
 */
export const goToForkling: { run: (() => void) | null } = { run: null }
