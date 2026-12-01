import { useState } from 'react';
import { useLoad } from '../../hooks/useLoad';

type PlaceLogo = { id: string; name: string };

const samplePlaces: PlaceLogo[] = [
  { id: 'sample-coffee', name: 'Fig & Fern Coffee' },
  { id: 'sample-books', name: 'The Dog-Eared Bookshop' },
  { id: 'sample-studio', name: 'Soft Clay Studio' },
  { id: 'sample-kitchen', name: 'Sunday Table Kitchen' },
];

export function PlaceLogoCarousel() {
  const { data } = useLoad<PlaceLogo[]>('/place-logos');
  const [paused, setPaused] = useState(false);
  const showingSamples = !data?.length;
  const places = data?.length ? data : samplePlaces;

  const rolling = places.length > 1;
  return (
    <section className="place-logos" aria-labelledby="place-logos-heading">
      <div className="section-heading">
        <h2 id="place-logos-heading">
          {showingSamples ? 'Example local places' : 'Places in the collective'}
        </h2>
        {rolling && (
          <button className="text-button place-logos-control" onClick={() => setPaused(!paused)}>
            {paused ? 'Play' : 'Pause'}
          </button>
        )}
      </div>
      <div className="place-logos-window">
        <div
          className={`place-logos-track${rolling ? ' rolling' : ''}${paused ? ' paused' : ''}`}
          style={
            { '--roll-duration': `${Math.max(18, places.length * 3)}s` } as React.CSSProperties
          }
        >
          {(rolling ? [false, true] : [false]).map((duplicate) => (
            <ul
              key={String(duplicate)}
              className="place-logos-group"
              aria-hidden={duplicate || undefined}
            >
              {places.map(({ id, name }) => (
                <li key={id}>
                  {showingSamples ? (
                    <span className="sample-place-logo">{name}</span>
                  ) : (
                    <img
                      src={`/api/place-logos/${encodeURIComponent(id)}`}
                      alt={duplicate ? '' : name}
                      loading="lazy"
                    />
                  )}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
