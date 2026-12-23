// All writers of the global shift version take the exclusive form; readers that
// persist a shift reference hold the shared form until their transaction commits.
export const SHIFT_PUBLICATION_LOCK_KEY = 72481561;
