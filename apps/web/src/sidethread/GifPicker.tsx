import { T, useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { isGiphyConfigured, searchGifs, trendingGifs, type GiphyGif } from "./giphyClient";

export function GifPicker(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onPick: (gif: GiphyGif) => void;
}) {
  const { open, onClose, onPick } = props;
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ReadonlyArray<GiphyGif>>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Moves DOM focus to the search field the picker mounts when it opens.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Holds the debounced GIPHY request until the query changes or the picker closes.
  useEffect(() => {
    if (!open || !isGiphyConfigured()) return;
    let cancelled = false;
    // oxlint-disable-next-line react/set-state-in-effect -- Covers the debounce wait, before the request settles.
    setLoading(true);
    const timeout = window.setTimeout(() => {
      const request = query.trim() ? searchGifs(query.trim()) : trendingGifs();
      void request.then((next) => {
        if (cancelled) return;
        setResults(next);
        setLoading(false);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [open, query]);

  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-label={gt("Pick a GIF")}
      className="absolute bottom-full left-0 z-30 mb-2 flex max-h-[55vh] w-80 flex-col overflow-hidden rounded-xl border bg-popover shadow-xl"
    >
      <div className="flex items-center gap-2 border-b px-2 py-2">
        <SearchIcon className="size-3.5 text-muted-foreground" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={gt("Search GIPHY…")}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button type="button" onClick={onClose} aria-label={gt("Close GIF picker")}>
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="min-h-24 flex-1 overflow-y-auto p-2">
        {!isGiphyConfigured() ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt("Add {variable} to enable GIF search.", { variable: "VITE_GIPHY_API_KEY" })}
          </p>
        ) : loading && results.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>Loading…</T>
          </p>
        ) : results.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No GIFs found.</T>
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {results.map((gif) => {
              const label = gif.title || gt("Select GIF");
              return (
                <Tooltip key={gif.id}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={label}
                        onClick={() => onPick(gif)}
                        className="overflow-hidden rounded-md bg-muted ring-1 ring-border hover:ring-primary"
                        style={{ aspectRatio: `${gif.width} / ${gif.height}` }}
                      />
                    }
                  >
                    <img
                      src={gif.previewUrl}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="size-full object-cover"
                    />
                  </TooltipTrigger>
                  <TooltipPopup>{label}</TooltipPopup>
                </Tooltip>
              );
            })}
          </div>
        )}
      </div>
      {isGiphyConfigured() ? (
        <div className="border-t px-2 py-1 text-3xs text-muted-foreground">
          <T>Powered by GIPHY</T>
        </div>
      ) : null}
    </div>
  );
}
