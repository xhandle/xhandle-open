import {loadSidebarPreferences,SIDEBAR_PREFERENCES_KEY} from './sidebarPreferences';

test('existing sidebar settings gain independent assurance visibility',()=>{
  try{
    localStorage.setItem(SIDEBAR_PREFERENCES_KEY,JSON.stringify({'code-architecture':false}));
    expect(loadSidebarPreferences()).toMatchObject({'code-architecture':false,'continuous-assurance':true});
    localStorage.setItem(SIDEBAR_PREFERENCES_KEY,JSON.stringify({'continuous-assurance':false}));
    expect(loadSidebarPreferences()).toMatchObject({'code-architecture':true,'continuous-assurance':false});
  }finally{localStorage.removeItem(SIDEBAR_PREFERENCES_KEY);}
});
