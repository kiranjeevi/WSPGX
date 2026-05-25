/**
 * Report writers — assemble human-readable .OUT and machine-readable .EDT
 * files from a SolveResult. .OUT is the engineer-facing tabular profile;
 * .EDT (TODO) is the parsable plot/postprocess data file.
 */

export { writeOut, formatStation } from './out-writer';
