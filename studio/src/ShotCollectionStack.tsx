export default function ShotCollectionStack({ frames, getMediaUrl }: {
  frames: readonly { mediaId: string }[];
  getMediaUrl: (id: string) => string | undefined;
}) {
  return <span className="shot-collection__stack" aria-hidden="true">
    {frames.slice(-3).map((frame, index) => {
      const url = getMediaUrl(frame.mediaId);
      return <span key={`${frame.mediaId}:${index}`}>{url && <img src={url} alt="" draggable={false} />}</span>;
    })}
  </span>;
}
