// Notas de versión de RADOME (ADR-0023): el texto de cada changeset tal cual, sin viñeta ni
// sangría. `node scripts/version.ts --sync` quita después los títulos «### Major Changes»…
module.exports = {
  getReleaseLine: async (changeset) => `\n${changeset.summary.trim()}\n`,
  getDependencyReleaseLine: async () => '',
};
