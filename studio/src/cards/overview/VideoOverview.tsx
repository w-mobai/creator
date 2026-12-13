import { isImportPending, isImportStopped } from '../card-utils';
import type { CardOverviewProps } from './types';

export function VideoOverview({ data, media, playing }: CardOverviewProps) {
  const picture = media.poster;
  const onError = () => media.setPosterError(true);
  const ready = !media.unavailableMedia && !media.mediaError && !isImportPending(data.videoImport) && !isImportStopped(data.videoImport);
  const classes = [
    'field-card__overview',
    'field-card__overview--video',
    'card-drag',
    picture && 'has-picture',
    ready && 'is-playable',
    playing && 'is-playing',
  ].filter(Boolean).join(' ');
  return (
    <div className={classes} aria-hidden="true">
      <div className="field-card__overview-picture">{picture && <img src={picture} alt="" draggable={false} onError={onError} />}</div>
    </div>
  );
}
