export const RADAR_PERIODS = {
  1: { label: '近1天' },
  7: { label: '近7天' },
  180: { label: '近半年' },
} as const;

export interface RadarFilters {
  days: keyof typeof RADAR_PERIODS;
  minLikes: number;
  maxFollowers: number;
}

export const DEFAULT_RADAR_FILTERS: RadarFilters = { days: 7, minLikes: 1000, maxFollowers: 10000 };

export function parseRadarFilters(value: unknown): RadarFilters | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { days, minLikes, maxFollowers } = value as Partial<RadarFilters>;
  if (days !== 1 && days !== 7 && days !== 180) return undefined;
  if (typeof minLikes !== 'number' || !Number.isSafeInteger(minLikes) || minLikes < 0) return undefined;
  if (typeof maxFollowers !== 'number' || !Number.isSafeInteger(maxFollowers) || maxFollowers < 0) return undefined;
  return { days, minLikes, maxFollowers };
}

export interface RadarVideo {
  id: string;
  title: string;
  author: string;
  authorId: string;
  published: number;
  likes: number;
}
export interface RadarResult {
  keyword: string;
  checkedAt: number;
  scanned: number;
  unknown: number;
  items: (RadarVideo & { followers: number })[];
}
export interface RadarProfile {
  id: string;
  name: string;
}
export interface RadarAPI {
  profiles(): Promise<RadarProfile[]>;
  search(keyword: string, filters: RadarFilters, profileId: string): Promise<RadarResult>;
  openVideo(id: string, profileId: string): Promise<void>;
  setupChrome(profileId: string): Promise<void>;
  cancel(): Promise<void>;
  onStatus(listener: (message: string) => void): () => void;
}
