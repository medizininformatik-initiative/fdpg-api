import { MODULE_METADATA } from '@nestjs/common/constants';

type ModuleImport = unknown | { forwardRef: () => unknown };

const resolve = (entry: ModuleImport): unknown =>
  entry && typeof entry === 'object' && 'forwardRef' in entry
    ? (entry as { forwardRef: () => unknown }).forwardRef()
    : entry;

/**
 * The application loads ProposalModule first; it reaches this module through FormDefinitionModule and
 * ConfigReleaseModule. A plain import of ProposalModule here is still undefined at that moment, and Nest refuses
 * to start ("The module at index [3] of the ConfigTemplateModule imports array is undefined").
 */
describe('ConfigTemplateModule', () => {
  it('has no undefined import when ProposalModule is loaded first, as the application does', async () => {
    const { ProposalModule } = await import('../../proposal/proposal.module');
    const { ConfigTemplateModule } = await import('../config-template.module');

    const imports: ModuleImport[] = Reflect.getMetadata(MODULE_METADATA.IMPORTS, ConfigTemplateModule);

    expect(imports.every((entry) => entry !== undefined)).toBe(true);
    expect(imports.map(resolve)).toContain(ProposalModule);
  });
});
