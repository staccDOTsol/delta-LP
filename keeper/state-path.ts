import {resolve} from 'node:path';

/** A new controller must never inherit the prior Fly worker journal or status. */
export function cloudStatePath(version:string,configured?:string){
  if(!/^v[1-9]\d*$/.test(version))throw new Error('Invalid keeper deployment version.');
  const expected=`/data/keeper-${version}`;
  if(configured?.startsWith('/data/keeper-')&&configured!==expected)
    throw new Error(`Keeper state path does not match the ${version} deployment.`);
  return resolve(configured??expected);
}
