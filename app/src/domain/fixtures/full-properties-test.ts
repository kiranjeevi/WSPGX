import type { Project } from '../project';

/**
 * Fixture modelled after WSPGX/Full_Properties_Test.wsw.
 *
 * Network:
 *   SO @ sta 0+00, invert 100.00
 *   JX @ sta 1+00, invert 103.00   (reach between them, 100 ft, 3-ft pipe, n=0.013)
 *   JX @ sta 2+00, invert 105.00
 *   SH @ sta 3+00, invert 110.00, Q = 1.0 cfs
 *
 * Note: reaches are implicit in WSPG (length comes from station difference between
 * consecutive elements). We keep that convention.
 */
export const fullPropertiesTest: Project = {
  title: ['Full Properties Test', 'Test created by automated test', 'Node-Link Architecture'],
  units: 'English',
  dialect: 'CFS-ft',
  sections: [
    { id: 1, kind: 'pipe', diameter: 3.0, count: 1, name: '3-ft RCP' },
  ],
  elements: [
    { id: 'n1', kind: 'SO', station: 0.0, invert: 100.0, sectionId: 1 },
    { id: 'n2', kind: 'JX', station: 100.0, invert: 103.0, sectionId: 1, manningN: 0.013, laterals: [] },
    { id: 'n3', kind: 'JX', station: 200.0, invert: 105.0, sectionId: 1, manningN: 0.013, laterals: [] },
    { id: 'n4', kind: 'SH', station: 300.0, invert: 110.0, sectionId: 1, Q: 1.0 },
  ],
  profiles: [{ qFactor: 1.0 }],
};
