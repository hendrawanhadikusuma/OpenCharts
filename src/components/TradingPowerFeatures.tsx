import { Globe, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatNewsTime, getNews, type NewsItem } from "@/services/news";

type NewsScope = "symbol" | "macro";

function NewsRows({ items, compact = false }: { items: NewsItem[]; compact?: boolean }) {
  return (
    <div className={cn("divide-y divide-border/30", compact && "-mx-3")}>
      {items.map((item) => {
        const content = (
          <>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground mb-0.5">
              <span>{formatNewsTime(item.published)}</span>
              <span>|</span>
              <span>{item.source}</span>
              {item.paywall && <span className="text-warning">Premium</span>}
            </div>
            <p className="text-xs leading-snug">{item.title}</p>
          </>
        );
        return item.storyUrl ? (
          <a key={item.id} href={item.storyUrl} target="_blank" rel="noreferrer" className="block px-3 py-2 hover:bg-secondary/30">
            {content}
          </a>
        ) : (
          <div key={item.id} className="px-3 py-2">{content}</div>
        );
      })}
    </div>
  );
}

export function NewsFeed({
  symbol,
  scope = "symbol",
  compact = false,
}: {
  symbol?: string;
  scope?: NewsScope;
  compact?: boolean;
}) {
  const requestKey = `${scope}:${symbol ?? ""}`;
  const [state, setState] = useState<{ key: string; items: NewsItem[]; error: boolean }>({
    key: "",
    items: [],
    error: false,
  });

  useEffect(() => {
    let cancelled = false;
    void getNews({ symbol, scope })
      .then((value) => {
        if (!cancelled) setState({ key: requestKey, items: value, error: false });
      })
      .catch(() => {
        if (!cancelled) {
          setState({ key: requestKey, items: [], error: true });
        }
      })
    return () => {
      cancelled = true;
    };
  }, [requestKey, scope, symbol]);

  const loading = state.key !== requestKey;
  const items = loading ? [] : state.items;
  const error = !loading && state.error;

  const body = loading ? (
    <div className="p-3 text-[10px] text-muted-foreground flex items-center gap-1.5"><RefreshCw className="h-3 w-3 animate-spin" /> Loading news…</div>
  ) : error ? (
    <div className="p-3 text-[10px] text-muted-foreground">News unavailable.</div>
  ) : items.length === 0 ? (
    <div className="p-3 text-[10px] text-muted-foreground">No news available for this feed.</div>
  ) : <NewsRows items={items} compact={compact} />;

  if (compact) return body;

  return (
    <Card>
      <CardHeader className="p-3 pb-0">
        <CardTitle className="text-sm flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><Globe className="h-4 w-4 text-accent" /> News</span>
          <span className="text-[9px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded bg-muted text-muted-foreground">TradingView</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-3 pt-2">
        <p className="text-[10px] text-muted-foreground mb-2">
          {scope === "macro" ? "Macro and market headlines" : `Latest headlines for ${symbol || "selected symbol"}`}
        </p>
        {body}
      </CardContent>
    </Card>
  );
}
