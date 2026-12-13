import type { Ref } from 'react';

export interface HiddenFileInputsProps {
  mediaInput: Ref<HTMLInputElement>;
  onMediaFiles: (files: File[]) => void;
}

export default function HiddenFileInputs({ mediaInput, onMediaFiles }: HiddenFileInputsProps) {
  return (
    <input
      ref={mediaInput}
      type="file"
      accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v"
      multiple
      hidden
      aria-label="视频文件"
      onChange={e => {
        onMediaFiles(Array.from(e.target.files ?? []));
        e.target.value = '';
      }}
    />
  );
}
