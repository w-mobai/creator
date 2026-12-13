import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Board, Workspace } from '../model';
import { VideoPlaybackSession, type VideoPlaybackSnapshot, type VideoPlayerSurface } from '../video-playback';
import { isNative, ensureNativeProject } from '../native';
import type { ToastOptions } from '../shell/Toasts';
import { videoIdentity } from './transcript-replacement';
import { errorMessage } from './utils';

/**
 * Which film plays where (FV-M4, CORE-10; CORE-32: moved out of App.tsx unchanged): one playback session shared by the
 * card player and the watching workbench, a request counter that drops stale plays, and the binding of players.
 */
export function usePlayback({board,workspaceRef,boardRef,pendingTranscriptEdits,notify,setBusy}:{
  board:Board|null;
  workspaceRef:RefObject<Workspace|null>;
  boardRef:RefObject<Board|null>;
  pendingTranscriptEdits:RefObject<Set<string>>;
  notify:(message:string,options?:ToastOptions)=>void;
  setBusy:Dispatch<SetStateAction<string>>;
}) {
  const [activeVideo,setActiveVideo] = useState<string|null>(null);
  const [videoPlaybackVersion,setVideoPlaybackVersion] = useState(0);
  // A hand-off nobody picks up within a second (the card is off the canvas) leaves the film paused (FV-M4).
  const playbackSession=useRef(new VideoPlaybackSession(run=>{window.setTimeout(run,1000);}));
  const playbackRequest=useRef(0);
  const playbackBoardId=board?.id;
  const setPendingTranscriptEdit=useCallback((id:string,dirty:boolean)=>{
    const key=JSON.stringify([playbackBoardId,id]);
    if(dirty)pendingTranscriptEdits.current.add(key);else pendingTranscriptEdits.current.delete(key);
  },[playbackBoardId]);
  const getVideoPlayback=useCallback((id:string)=>{
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    const key=JSON.stringify([playbackBoardId,id]);
    const identity=data?videoIdentity(data):'';
    return {
      ...playbackSession.current.get(key,identity),
      muted:playbackSession.current.getMuted(key,identity),
      playbackRate:playbackSession.current.getPlaybackRate(key,identity),
    };
  },[playbackBoardId]);
  const toggleVideoMute=useCallback((id:string)=>{
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    if(data?.kind==='video')playbackSession.current.toggleMuted(JSON.stringify([playbackBoardId,id]),videoIdentity(data));
  },[playbackBoardId]);
  const setVideoPlaybackRate=useCallback((id:string,rate:number)=>{
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    if(data?.kind==='video')playbackSession.current.setPlaybackRate(JSON.stringify([playbackBoardId,id]),videoIdentity(data),rate);
  },[playbackBoardId]);
  const readLiveVideoPlayback=useCallback((id:string)=>{
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    return playbackSession.current.readLive(JSON.stringify([playbackBoardId,id]),data?videoIdentity(data):'');
  },[playbackBoardId]);
  const subscribeVideoPlayback=useCallback((id:string,listener:(snapshot:VideoPlaybackSnapshot)=>void)=>{
    return playbackSession.current.subscribe(JSON.stringify([playbackBoardId,id]),listener);
  },[playbackBoardId]);
  const bindVideoPlayer=useCallback((id:string,surface:VideoPlayerSurface,player:HTMLVideoElement|null)=>{
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    playbackSession.current.bind(JSON.stringify([playbackBoardId,id]),data?videoIdentity(data):'',surface,player);
  },[playbackBoardId]);
  const captureVideoPlayback=useCallback((id:string,surface:VideoPlayerSurface,player:HTMLVideoElement)=>playbackSession.current.capture(JSON.stringify([playbackBoardId,id]),surface,player),[playbackBoardId]);
  const restoreVideoPlayback=useCallback((id:string,surface:VideoPlayerSurface,player:HTMLVideoElement)=>playbackSession.current.restore(JSON.stringify([playbackBoardId,id]),surface,player),[playbackBoardId]);
  const playVideo=useCallback((id:string|null,time?:number)=>{
    const request=++playbackRequest.current;
    if(!id){playbackSession.current.stop();setActiveVideo(null);return;}
    const target=boardRef.current;const node=target?.nodes.find(n=>n.id===id);if(!node||!target)return;
    const identity=videoIdentity(node.data);
    const begin=()=>{
      const current=workspaceRef.current?.boards.find(item=>item.id===target.id)?.nodes.find(item=>item.id===id);
      if(request!==playbackRequest.current||workspaceRef.current?.activeBoardId!==target.id||!current||videoIdentity(current.data)!==identity)return;
      playbackSession.current.requestPlay(JSON.stringify([target.id,id]),identity,time);
      setActiveVideo(id);setVideoPlaybackVersion(value=>value+1);
    };
    if(node.data.url?.startsWith('media:')&&node.data.nativeAssetId&&!node.data.mediaId&&!node.data.nativeImportJobId&&isNative()){
      setBusy('正在连接原始素材…');
      void ensureNativeProject(node).then(begin).catch(error=>notify(`无法连接原素材：${errorMessage(error)}`)).finally(()=>setBusy(''));
    }else begin();
  },[notify]);
  const isVideoPlaying=useCallback((id?:string)=>{
    if(!id)return playbackSession.current.isPlaying();
    const data=workspaceRef.current?.boards.find(item=>item.id===playbackBoardId)?.nodes.find(item=>item.id===id)?.data;
    return playbackSession.current.isPlaying(JSON.stringify([playbackBoardId,id]),data?videoIdentity(data):undefined);
  },[playbackBoardId]);
  const pauseVideo=useCallback(()=>{
    ++playbackRequest.current;
    const paused=playbackSession.current.pause();
    if(paused)setVideoPlaybackVersion(value=>value+1);
    return paused;
  },[]);
  const seekVideoTo=useCallback((id:string,time:number)=>{
    const board=boardRef.current;
    const node=board?.nodes.find(item=>item.id===id);
    if(board&&node?.data.kind==='video')playbackSession.current.seekTo(JSON.stringify([board.id,id]),videoIdentity(node.data),time,node.data.duration);
  },[boardRef]);
  const seekVideoBy=useCallback((id:string,deltaSeconds:number)=>{
    const target=boardRef.current;const node=target?.nodes.find(n=>n.id===id);
    if(!node||!target||node.data.kind!=='video')return false;
    const request=++playbackRequest.current;
    const identity=videoIdentity(node.data);
    const commit=()=>{
      const current=workspaceRef.current?.boards.find(item=>item.id===target.id)?.nodes.find(item=>item.id===id);
      if(request!==playbackRequest.current||workspaceRef.current?.activeBoardId!==target.id||!current||videoIdentity(current.data)!==identity)return;
      playbackSession.current.seekBy(JSON.stringify([target.id,id]),identity,deltaSeconds,current.data.duration);
      setActiveVideo(id);
      setVideoPlaybackVersion(value=>value+1);
    };
    if(node.data.url?.startsWith('media:')&&node.data.nativeAssetId&&!node.data.mediaId&&!node.data.nativeImportJobId&&isNative()){
      setBusy('正在连接原始素材…');
      void ensureNativeProject(node).then(commit).catch(error=>notify(`无法连接原素材：${errorMessage(error)}`)).finally(()=>setBusy(''));
    }else commit();
    return true;
  },[notify]);
  return {activeVideo,setActiveVideo,videoPlaybackVersion,setVideoPlaybackVersion,playbackSession,playbackRequest,setPendingTranscriptEdit,getVideoPlayback,toggleVideoMute,setVideoPlaybackRate,readLiveVideoPlayback,subscribeVideoPlayback,bindVideoPlayer,captureVideoPlayback,restoreVideoPlayback,playVideo,pauseVideo,seekVideoTo,seekVideoBy,isVideoPlaying};
}
