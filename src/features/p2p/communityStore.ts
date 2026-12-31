import { invoke } from '@tauri-apps/api/core';
import type { SavedCommunity } from './protocol';

const fixture=()=>import.meta.env.DEV&&(window as unknown as {__OPEN_CORD_TEST_P2P__?:boolean}).__OPEN_CORD_TEST_P2P__===true;
const testKey=(accountId:string)=>'opencord-p2p-test-rooms:'+encodeURIComponent(accountId);
export async function loadRooms(accountId:string):Promise<SavedCommunity[]>{
  if(fixture()){
    const raw=localStorage.getItem(testKey(accountId));
    return raw?JSON.parse(raw) as SavedCommunity[]:[];
  }
  const rooms=await invoke<unknown>('p2p_rooms_load',{accountId});
  if(!Array.isArray(rooms))throw new Error('Secure community storage is unavailable.');
  return rooms as SavedCommunity[];
}
export async function saveRooms(accountId:string,rooms:SavedCommunity[]):Promise<void>{
  if(rooms.length>32)throw new Error('Community limit reached (32). Delete an unused community first.');
  if(fixture()){
    localStorage.setItem(testKey(accountId),JSON.stringify(rooms));
    return;
  }
  await invoke('p2p_rooms_save',{accountId,rooms});
}
