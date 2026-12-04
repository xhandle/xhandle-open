import {useEffect} from 'react';
import {QUICK_SEARCH_COLLECT, filterSearchEntries, isSearchVisible} from '../../components/quickSearchUtils';
import {latestScenario} from './scenarioCatalog';
export default function useScenarioQuickSearch(hostRef, records, reveal) {
  useEffect(() => {
    let live = true;
    const available = () => live && isSearchVisible(hostRef.current);
    const entry = record => ({id:`scenario-catalog:${record.id}`, kind:'Scenario', label:latestScenario(record).scenario,
      text:[latestScenario(record).mode,latestScenario(record).conditions,latestScenario(record).assumptions].join(' · '),
      activate:() => available() && reveal(record.id)});
    const collect = event => {
      if (!available()) return;
      event.detail.entries.push(...records.slice(0,100).map(entry));
      event.detail.providers?.push(async (query,signal) => {
        const found=[];
        for (let index=100; index<records.length && found.length<200; index++) {
          if (signal?.aborted || !available()) return [];
          const item=entry(records[index]);if (filterSearchEntries([item],query).length) found.push(item);
          if (index % 256 === 0) await new Promise(resolve=>setTimeout(resolve,0));
        }
        return found;
      });
    };
    window.addEventListener(QUICK_SEARCH_COLLECT,collect);
    return () => {live=false;window.removeEventListener(QUICK_SEARCH_COLLECT,collect);};
  },[hostRef,records,reveal]);
}
