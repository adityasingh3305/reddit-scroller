import { useCallback, useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from "react";
import { api, RateLimitError, type CommentNode, type RedditPost } from "../lib/reddit";
import { fmtScore, timeAgo } from "../lib/media";
import { IconAlert, IconSpinner, IconX } from "./icons";

function Thread({ node }: { node: CommentNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const deleted = node.author === "[deleted]";

  return (
    <div className="py-2">
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="group/th flex w-full items-center gap-2 text-left"
        title={collapsed ? "Expand thread" : "Collapse thread"}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
            collapsed ? "bg-ember-500" : "bg-ink-600 group-hover/th:bg-ember-500"
          }`}
        />
        <span
          className={`shrink-0 font-mono text-[11px] font-medium ${
            deleted ? "text-fog-600" : "text-fog-300"
          }`}
        >
          {node.author}
        </span>
        {node.isOP && (
          <span className="shrink-0 rounded border border-ember-500/30 bg-ember-500/15 px-1 font-mono text-[9px] font-bold text-ember-400">
            OP
          </span>
        )}
        <span className="shrink-0 font-mono text-[10px] text-fog-600">
          {fmtScore(node.score)} pt · {timeAgo(node.created)}
        </span>
        {collapsed && node.replies.length > 0 && (
          <span className="shrink-0 font-mono text-[10px] text-ember-400">
            +{node.replies.length} hidden
          </span>
        )}
      </button>

      {!collapsed && (
        <>
          <p
            className={`mt-1 break-words pl-3.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
              deleted ? "italic text-fog-600" : "text-fog-100/90"
            }`}
          >
            {node.body || "[removed]"}
          </p>
          {node.replies.length > 0 && (
            <div className="ml-[5px] mt-1 border-l border-ink-700/80 pl-3">
              {node.replies.map((r) => (
                <Thread key={r.id} node={r} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function CommentsSheet({ post, onClose }: { post: RedditPost; onClose: () => void }) {
  const [comments, setComments] = useState<CommentNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState("confidence");

  const load = useCallback(
    async (s: string) => {
      setComments(null);
      setError(null);
      try {
        setComments(await api.fetchComments(post.permalink, s));
      } catch (e) {
        setError(
          e instanceof RateLimitError
            ? "Reddit is rate-limiting requests — wait a few seconds and retry."
            : "Couldn't load this discussion."
        );
      }
    },
    [post.permalink]
  );

  useEffect(() => {
    load(sort);
  }, [load, sort]);

  /* swipe the sheet down to close — only while the list is scrolled to the top */
  const listRef = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const onDragStart = (e: ReactTouchEvent) => {
    const list = listRef.current;
    if (list && list.scrollTop > 4) {
      startY.current = null;
      return;
    }
    startY.current = e.touches[0].clientY;
  };
  const onDragMove = (e: ReactTouchEvent) => {
    if (startY.current === null) return;
    const dy = e.touches[0].clientY - startY.current;
    if (dy > 0) {
      if (!dragging) setDragging(true);
      setDragY(Math.min(dy, 480));
    } else if (dragging) {
      setDragY(0);
    }
  };
  const onDragEnd = () => {
    const shouldClose = dragY > 110;
    startY.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldClose) onClose();
  };

  return (
    <div
      onTouchStart={onDragStart}
      onTouchMove={onDragMove}
      onTouchEnd={onDragEnd}
      style={{
        transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
        transition: dragging ? "none" : "transform 0.32s cubic-bezier(0.25,0.8,0.3,1)",
      }}
      className="absolute inset-x-0 bottom-0 z-30 flex h-[78%] flex-col rounded-t-2xl border-x border-t border-ink-700 bg-ink-900/[0.985] pb-[env(safe-area-inset-bottom)] shadow-[0_-24px_70px_rgba(0,0,0,0.65)] backdrop-blur-md md:h-[72%]"
    >
      <span className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink-600" />

      <div className="flex shrink-0 items-start gap-3 border-b border-ink-800 px-4 pb-3 pt-3 md:px-6">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-fog-500">
            r/{post.subreddit} · {fmtScore(post.num_comments ?? 0)} comments
          </p>
          <h3 className="mt-0.5 truncate text-sm font-semibold text-fog-100">{post.title}</h3>
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="h-8 shrink-0 rounded-md border border-ink-700 bg-ink-850 px-2 font-mono text-[11px] text-fog-300 outline-none transition-colors hover:border-ink-600"
        >
          <option value="confidence">best</option>
          <option value="top">top</option>
          <option value="new">new</option>
          <option value="old">old</option>
          <option value="controversial">spicy</option>
        </select>
        <button
          onClick={onClose}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-ink-700 bg-ink-850 text-fog-300 transition-all hover:border-ink-600 hover:text-fog-100 active:scale-90"
          title="Close comments"
        >
          <IconX className="h-4 w-4" />
        </button>
      </div>

      <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-2 md:px-6">
        {error && (
          <div className="anim-fade py-14 text-center">
            <IconAlert className="mx-auto h-7 w-7 text-gold-400" />
            <p className="mx-auto mt-3 max-w-xs text-sm text-fog-500">{error}</p>
            <button
              onClick={() => load(sort)}
              className="mt-4 h-9 rounded-lg bg-ember-500 px-4 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
            >
              Retry
            </button>
          </div>
        )}

        {!error && comments === null && (
          <div className="flex flex-col items-center gap-3 py-16 text-fog-500">
            <IconSpinner className="h-6 w-6 text-ember-400" />
            <p className="font-mono text-xs">pulling the discussion…</p>
          </div>
        )}

        {!error && comments !== null && comments.length === 0 && (
          <p className="py-14 text-center font-mono text-xs text-fog-500">
            quiet in here — no comments yet
          </p>
        )}

        {!error &&
          comments?.map((c) => <Thread key={c.id} node={c} />)}
      </div>
    </div>
  );
}
