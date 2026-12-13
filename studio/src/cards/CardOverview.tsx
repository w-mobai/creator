import { VideoOverview } from './overview/VideoOverview';
import { ImageOverview } from './overview/ImageOverview';
import type { CardOverviewProps } from './overview/types';

export { overviewText, unbreakableHyphens } from './overview/text';

export function CardOverview(props: CardOverviewProps) {
  if (props.data.kind === 'image') return <ImageOverview {...props} />;
  if (props.data.kind === 'note' && props.data.tags?.includes('逐字稿')) {
    const preview = props.data.sourceStatus === 'transcribing'
      ? (props.data.excerptNote || '正在识别逐字稿…')
      : (props.data.transcript?.map(l => l.text).join(' ') || props.data.body || props.data.excerptNote || '逐字稿');
    return (
      <div className="field-card__overview field-card__overview--transcript card-drag" aria-hidden="true">
        <p>{preview.slice(0, 240)}</p>
      </div>
    );
  }
  return <VideoOverview {...props} />;
}
