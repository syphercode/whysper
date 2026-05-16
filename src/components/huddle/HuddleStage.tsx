import { useMemo } from 'react';
import { Participant } from 'livekit-client';
import { HuddleTile } from './HuddleTile';
import type { ReactionEvent } from './useHuddle';

interface Props {
  participants: Participant[];
  activeSpeakers: Set<string>;
  handsUp: Set<string>;
  reactions: ReactionEvent[];
  isLocal: (p: Participant) => boolean;
  screenSharer: Participant | null;
  compact?: boolean;
}

function gridClasses(count: number, compact: boolean): string {
  if (compact) {
    if (count <= 1) return 'grid-cols-1';
    if (count <= 4) return 'grid-cols-2';
    return 'grid-cols-2';
  }
  if (count <= 1) return 'grid-cols-1';
  if (count <= 2) return 'grid-cols-2';
  if (count <= 4) return 'grid-cols-2';
  if (count <= 9) return 'grid-cols-3';
  return 'grid-cols-4';
}

export function HuddleStage({
  participants, activeSpeakers, handsUp, reactions, isLocal, screenSharer, compact
}: Props) {
  // Latest reaction emoji per identity (used by the tile overlay)
  const latestEmojiByIdentity = useMemo(() => {
    const m: Record<string, string> = {};
    for (const r of reactions) m[r.identity] = r.emoji;
    return m;
  }, [reactions]);

  if (screenSharer) {
    // Screen share layout: one big tile + thumbnail strip
    const others = participants;
    return (
      <div className={`flex-1 flex ${compact ? 'flex-col' : 'flex-row'} gap-2 p-2 overflow-hidden`}>
        <div className={`${compact ? 'h-1/2' : 'flex-1'} min-w-0`}>
          <HuddleTile
            participant={screenSharer}
            isLocal={isLocal(screenSharer)}
            isActiveSpeaker={activeSpeakers.has(screenSharer.identity)}
            handUp={handsUp.has(screenSharer.identity)}
            source="screen"
            emoji={latestEmojiByIdentity[screenSharer.identity]}
            label={`${screenSharer.name ?? screenSharer.identity} — screen`}
          />
        </div>
        <div className={`${compact ? 'h-1/2 grid' : 'w-44 flex flex-col'} gap-2 overflow-y-auto ${compact ? 'grid-cols-2' : ''}`}>
          {others.map(p => (
            <HuddleTile
              key={`cam:${p.identity}`}
              participant={p}
              isLocal={isLocal(p)}
              isActiveSpeaker={activeSpeakers.has(p.identity)}
              handUp={handsUp.has(p.identity)}
              emoji={latestEmojiByIdentity[p.identity]}
            />
          ))}
        </div>
      </div>
    );
  }

  const grid = gridClasses(participants.length, !!compact);
  return (
    <div className={`flex-1 grid ${grid} gap-2 p-2 auto-rows-fr overflow-auto`}>
      {participants.map(p => (
        <HuddleTile
          key={`cam:${p.identity}`}
          participant={p}
          isLocal={isLocal(p)}
          isActiveSpeaker={activeSpeakers.has(p.identity)}
          handUp={handsUp.has(p.identity)}
          emoji={latestEmojiByIdentity[p.identity]}
        />
      ))}
    </div>
  );
}
