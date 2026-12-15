// Tags stickers as they are added, once Smart tags is set up and the person has not turned that off. Only stickers
// added after the download count: the existing library is tagged when the person asks, not behind their back.

import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library } from '@stickerkit/core';
import { getJobs, tag } from './jobs';
import { getInstalled } from './store';
import { useAutoTagNew } from '../settings';

export function useAutoTagging(lib: Library) {
  const [setting] = useAutoTagNew();
  const waiting = useLiveQuery(async () => {
    const since = getInstalled().vision?.at;
    if (!since) return [];
    return (await lib.list()).filter((s) => !s.autoBy && s.createdAt >= since);
  }, [lib, getInstalled().vision?.at]);
  useEffect(() => {
    if (setting !== 'on' || !waiting?.length || getJobs().tagging) return;
    const timer = setTimeout(() => void tag(lib, waiting), 2500);
    return () => clearTimeout(timer);
  }, [lib, setting, waiting]);
}
