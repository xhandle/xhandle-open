/* global globalThis */
import {buildCodeDiff} from './codeDiff';

globalThis.onmessage = ({data}) => {
  try { globalThis.postMessage({result:buildCodeDiff(data.before,data.after)}); }
  catch (error) { globalThis.postMessage({error:error.message}); }
};
