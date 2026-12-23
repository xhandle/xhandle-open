import {displayStatement,resultStatement} from './stpaResultStyle';

test('saved hazard statements preserve IDs and operating conditions',()=>{
  expect(displayStatement('Hazard','H-001 HYPOTHETICAL: vehicle moves during restart\nH-002 Possible: missing feedback'))
    .toBe('H-001 Vehicle moves during restart\nH-002 Missing feedback');
  expect(displayStatement('Hazard','OS-01-P02-H-003 HYPOTHETICAL: signal arrives late'))
    .toBe('OS-01-P02-H-003 Signal arrives late');
  expect(displayStatement('Source Evidence','Possible: missing feedback')).toBe('Possible: missing feedback');
  expect(resultStatement('Uncertain sensor state persists')).toBe('Uncertain sensor state persists');
});
