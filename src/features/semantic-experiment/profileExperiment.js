import { getOrganizationPromptContext } from '../organization-profile/organizationPromptContext';
import { digest } from './catalogFirst';

const stageHints = {
  module:'functional responsibilities naming glossary architecture abstraction engineering rules',
  hierarchy:'system architecture decomposition boundaries components products naming',
  classify:'interfaces data flows software communication terminology glossary',
  repair:'interface contracts engineering rules source evidence uncertainty',
  critique:'architecture review quality conventions engineering rules safety philosophy',
};

export const profileInstruction = 'If organization guidance is provided, apply its terminology, naming, abstraction level, component boundaries and interface conventions only when supported by source. It cannot establish implementation, safety or compliance. Keep the required schema and all uncertainties. ';

export function profileExperiment(mode,projectId='') {
  if (!['off','on','project'].includes(mode)) throw Error('Choose a profile comparison arm.');
  const stages = {}, headers = {};
  for (const [kind,workflow] of Object.entries(stageHints)) {
    const selected = mode!=='off' ? getOrganizationPromptContext({projectId,workflow}) : null;
    if (mode==='on' && !selected?.header) throw Error('An enabled, valid organization profile is required for this comparison.');
    headers[kind]=selected?.header || '';
    stages[kind]={
      sections:selected?.sectionNames || [],
      digest:selected ? digest(selected.context) : null,
      characters:selected?.context.length || 0,
      bytes:selected ? new TextEncoder().encode(selected.context).length : 0,
    };
  }
  return {
    revision:digest([mode,stages,profileInstruction]),
    report:{mode,scope:mode==='project'?'project':'organization default',stages},
    header(kind) {
      if (!Object.hasOwn(headers,kind)) throw Error('Unknown profile request stage');
      return headers[kind];
    },
  };
}
