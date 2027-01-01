import { invoke } from '@tauri-apps/api/core';
import type { Attachment } from './types';
export const GENERIC_PREVIEW_BYTES=20*1024*1024;
export const RECORDED_VIDEO_PREVIEW_BYTES=52*1024*1024;
const RECORDED_VIDEO_PLAIN_BYTES=50*1024*1024;
export function isRecordedVideo(attachment:Attachment):boolean {
  const match=/^video-message-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(webm|mp4)$/.exec(attachment.originalFilename);
  return !!match&&attachment.mimeType===`video/${match[1]}`;
}
export function isDeferredRecordedVideo(attachment:Attachment):boolean {
  return isRecordedVideo(attachment)&&attachment.sizeBytes>GENERIC_PREVIEW_BYTES&&attachment.sizeBytes<=RECORDED_VIDEO_PREVIEW_BYTES;
}
export async function loadRecordedVideo(attachment:Attachment,accountId:string):Promise<string> {
  if(!isDeferredRecordedVideo(attachment))throw new Error('Recorded video cannot be previewed.');
  const data=await invoke<ArrayBuffer>('attachments_preview_recorded',{attachmentId:attachment.id,messageId:attachment.messageId,accountId});
  if(!(data instanceof ArrayBuffer)||data.byteLength===0||data.byteLength>RECORDED_VIDEO_PLAIN_BYTES)throw new Error('Invalid recorded video response.');
  return URL.createObjectURL(new Blob([data],{type:attachment.mimeType}));
}
