global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("lucide-react", () => {
  const Icon = () => <span />;
  return new Proxy({}, { get: () => Icon });
});

const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const { ActivitiesButton, ActivityProvider, visibleActivityEntries, useActivityCenter } = require("./ActivityCenter");

test('desktop diagnostics report failures and throttle progress without collecting normal activity messages', () => {
  jest.useFakeTimers();
  const reportActivity = jest.fn();
  const previous = window.xhandleDesktop;
  window.xhandleDesktop = {reportActivity};
  let api;
  function Capture() { api = useActivityCenter(); return null; }
  const host = document.createElement('div'), root = createRoot(host);
  try {
    act(() => root.render(<ActivityProvider><Capture /></ActivityProvider>));
    act(() => api.startActivity('private-project-id', {title:'Software Requirements',step:0,total:100,message:'Do not log this prompt'}));
    expect(reportActivity).toHaveBeenLastCalledWith(expect.objectContaining({phase:'Software Requirements',status:'running',transition:true}));
    expect(JSON.stringify(reportActivity.mock.calls)).not.toMatch(/private-project-id|Do not log/);
    const initial = reportActivity.mock.calls.length;
    act(() => api.updateActivity('private-project-id', {step:10}));
    expect(reportActivity).toHaveBeenCalledTimes(initial);
    act(() => api.finishActivity('private-project-id','error','Storage transaction failed.'));
    expect(reportActivity).toHaveBeenLastCalledWith(expect.objectContaining({status:'error',message:'Storage transaction failed.',completed:10}));
    reportActivity.mockImplementation(() => { throw new Error('Bridge unavailable'); });
    act(() => api.startActivity('other', {title:'Other'}));
    expect(api.activities.get('other').status).toBe('running');
  } finally {
    act(() => root.unmount());window.xhandleDesktop=previous;jest.clearAllTimers();jest.useRealTimers();
  }
});

test("omits paused recoverable work from Activities", () => {
  const activities = new Map([
    ["paused-review", { status: "paused", title: "Review" }],
    ["running-task", { status: "running", title: "Task" }],
  ]);
  expect(visibleActivityEntries(activities).map(([id]) => id)).toEqual(["running-task"]);
});

describe("ActivitiesButton", () => {
  let host;
  let root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(
        <ActivityProvider>
          <ActivitiesButton />
        </ActivityProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test("renders its dropdown in a viewport-level topmost portal", () => {
    const button = host.querySelector('button[title="Activities"]');
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    const dropdown = document.getElementById("activities-dropdown");
    expect(dropdown).not.toBeNull();
    expect(dropdown.className).toContain("fixed");
    expect(dropdown.className).toContain("z-[2147483000]");
    expect(dropdown.parentElement).toBe(document.body);
    expect(host.contains(dropdown)).toBe(false);
    expect(dropdown.textContent).toContain("No active activities.");
  });

  test("closes the portal with Escape and restores focus to the trigger", () => {
    const button = host.querySelector('button[title="Activities"]');
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.getElementById("activities-dropdown")).not.toBeNull();

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

    expect(document.getElementById("activities-dropdown")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

test('review activity shows its stage and elapsed label without a percentage or numeric progress value',()=>{
 let api;function Capture(){api=useActivityCenter();return <ActivitiesButton/>;}
 const host=document.createElement('div');document.body.appendChild(host);const root=createRoot(host);
 try{
  act(()=>root.render(<ActivityProvider><Capture/></ActivityProvider>));
  act(()=>api.startActivity('review',{title:'STPA review'}));
  act(()=>api.updateActivity('review',{step:90,total:100,indeterminate:true,statusLabel:'Analyzing',message:'Inspecting the complete dataset.',progressLabel:'Elapsed 2m 5s · Last recorded activity 35s ago'}));
  act(()=>host.querySelector('button').click());const dropdown=document.getElementById('activities-dropdown');
  expect(dropdown.textContent).toContain('Analyzing');expect(dropdown.textContent).toContain('Elapsed 2m 5s');expect(dropdown.textContent).not.toContain('90%');expect(dropdown.querySelector('[role="progressbar"]').hasAttribute('aria-valuenow')).toBe(false);
  act(()=>api.updateActivity('review',{step:1,total:2,indeterminate:false,statusLabel:undefined,progressLabel:undefined}));
  expect(dropdown.textContent).toContain('50%');expect(dropdown.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('50');
 }finally{act(()=>root.unmount());host.remove();}
});

test('desktop progress diagnostics flush the last throttled update',()=>{
 jest.useFakeTimers();const previous=window.xhandleDesktop,reportActivity=jest.fn();window.xhandleDesktop={reportActivity};
 let api;function Capture(){api=useActivityCenter();return null;}
 const root=createRoot(document.createElement('div'));
 try{
  act(()=>root.render(<ActivityProvider><Capture /></ActivityProvider>));
  act(()=>api.startActivity('synthetic-task',{title:'Hazard analysis',step:0,total:280}));
  act(()=>api.updateActivity('synthetic-task',{step:34}));
  expect(reportActivity).toHaveBeenCalledTimes(1);
  act(()=>jest.advanceTimersByTime(1000));
  expect(reportActivity).toHaveBeenLastCalledWith(expect.objectContaining({completed:34,total:280,transition:false}));
  act(()=>jest.advanceTimersByTime(2000));expect(reportActivity).toHaveBeenCalledTimes(2);
 }finally{act(()=>root.unmount());window.xhandleDesktop=previous;jest.clearAllTimers();jest.useRealTimers();}
});

test('active projects group by workspace and navigate from the dropdown and compact table', () => {
  const { activeProjectEntries } = require('./ActiveProjectsModal');
  let api;
  const navigate = jest.fn();
  function Capture() { api = useActivityCenter(); return <ActivitiesButton onOpenProject={navigate} />; }
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  try {
    act(() => root.render(<ActivityProvider><Capture /></ActivityProvider>));
    const project = { id: 'p', name: 'Example', workspace: 'code-architecture' };
    act(() => {
      api.startActivity('one', { title: 'Analysis', project });
      api.startActivity('two', { title: 'Requirements', project });
      api.startActivity('three', { title: 'Design', project: { ...project, workspace: 'design' } });
    });
    act(() => api.updateActivity('three', { statusLabel: 'Preparing sources', message: 'Reconciling saved sections', progressLabel: '2 of 6 sections saved', step: 2, total: 6 }));
    expect(activeProjectEntries(api.activities)).toHaveLength(2);
    act(() => host.querySelector('button[title="Activities"]').click());
    const drop = document.getElementById('activities-dropdown');
    act(() => [...drop.querySelectorAll('button')].find(b => b.textContent === 'Example · Analysis').click());
    expect(navigate).toHaveBeenLastCalledWith(project);
    expect(document.getElementById('activities-dropdown')).toBe(null);
    act(() => host.querySelector('button[title="Activities"]').click());
    act(() => [...document.querySelectorAll('#activities-dropdown button')].find(b => b.textContent.includes('Active projects')).click());
    const dialog = document.querySelector('[role="dialog"][aria-label="Active projects"]');
    expect(dialog.textContent).toContain('Preparing sources · 33%');
    expect(dialog.textContent).toContain('Reconciling saved sections');
    expect(dialog.textContent).toContain('2 of 6 sections saved');
    expect(dialog.querySelectorAll('thead th')).toHaveLength(4);
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(2);
    act(() => dialog.querySelector('tbody button').click());
    expect(navigate).toHaveBeenLastCalledWith(project);
    expect(document.querySelector('[role="dialog"][aria-label="Active projects"]')).toBe(null);
    act(() => api.updateActivity('one', { status: 'paused' }));
    act(() => api.updateActivity('two', { status: 'error' }));
    expect(activeProjectEntries(api.activities)).toHaveLength(1);
  } finally { act(() => root.unmount()); host.remove(); }
});
