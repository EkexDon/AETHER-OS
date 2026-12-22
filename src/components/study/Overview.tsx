import { Copy, Flame, GraduationCap, List, Play, Plus, Sparkles } from "lucide-react";
import { heatLevel, heatOffset, weekday } from "../../lib/study/format";
import { useStudyStore } from "../../lib/studyStore";
import type { StudyDayCount, StudyOverview } from "../../types/study";
import { Badge, Button, Card, EmptyState, IconButton, ListRow, Spinner, useToast } from "../../ui";

const EXAMPLE = `What is the capital of Austria? :: Vienna

der Hund ::: the dog

Why does the moon have phases?
?
We see different parts of its sunlit half.

#flashcards/biology
The ==mitochondria== produce ATP.`;

function Forecast({ days }: { days: StudyDayCount[] }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <ul className="study-forecast" aria-label="Cards scheduled in the next 7 days">
      {days.map((d, i) => (
        <li key={d.day}>
          <span className="study-muted tabular">{d.count}</span>
          <span className="study-bar-track" aria-hidden="true">
            <span className="study-bar" style={{ height: `${(d.count / max) * 100}%` }} />
          </span>
          <span className="study-muted">{i === 0 ? "Today" : weekday(d.day)}</span>
        </li>
      ))}
    </ul>
  );
}

function Heatmap({ days }: { days: StudyDayCount[] }) {
  const max = Math.max(0, ...days.map((d) => d.count));
  const active = days.filter((d) => d.count > 0).length;
  return (
    <div className="study-heatmap" role="img" aria-label={`Reviews in the last 12 weeks: ${active} active days`}>
      {Array.from({ length: heatOffset(days) }, (_, i) => (
        <span key={`pad-${i}`} />
      ))}
      {days.map((d) => (
        <span key={d.day} className={`study-heat level-${heatLevel(d.count, max)}`} title={`${d.day}: ${d.count} reviews`} />
      ))}
    </div>
  );
}

function Empty() {
  const toast = useToast();
  const copy = () => {
    navigator.clipboard.writeText(EXAMPLE).then(
      () => toast.success("Example copied"),
      () => toast.error("Could not copy the example"),
    );
  };
  return (
    <div className="study-empty">
      <EmptyState
        icon={GraduationCap}
        title="No flashcards yet"
        description="Write cards in any note and they show up here: use :: for a question and answer, ::: for both directions, a line with only ? for longer cards, and ==highlights== under a #flashcards tag."
        action={
          <div className="study-actions">
            <Button variant="primary" iconLeft={<Sparkles size={14} />} onClick={() => useStudyStore.getState().openGenerate(null)}>
              Generate from a note
            </Button>
            <Button iconLeft={<Plus size={14} />} onClick={() => useStudyStore.getState().openAdd(null)}>
              Add card
            </Button>
          </div>
        }
      />
      <Card className="study-example">
        <pre>{EXAMPLE}</pre>
        <IconButton label="Copy example" icon={<Copy size={14} />} onClick={copy} />
      </Card>
    </div>
  );
}

function Decks({ overview }: { overview: StudyOverview }) {
  const { start, browse } = useStudyStore.getState();
  return (
    <section aria-label="Decks">
      <div className="study-section-head">
        <h2>Decks</h2>
        <Button size="sm" variant="ghost" iconLeft={<List size={14} />} onClick={() => browse(null)}>
          Browse all cards
        </Button>
      </div>
      <Card padding="sm">
        {overview.decks.map((deck) => (
          <ListRow
            key={deck.name}
            icon={<GraduationCap size={16} />}
            title={deck.name}
            description={`${deck.total} card${deck.total === 1 ? "" : "s"}${deck.suspended ? ` · ${deck.suspended} suspended` : ""}`}
            meta={
              <span className="study-counts">
                {deck.new > 0 && <Badge variant="info">{deck.new} new</Badge>}
                {deck.learning > 0 && <Badge variant="warning">{deck.learning} learning</Badge>}
                {deck.due > 0 && <Badge variant="accent">{deck.due} due</Badge>}
              </span>
            }
            actions={<IconButton size="sm" label={`Browse ${deck.name}`} icon={<List size={14} />} onClick={() => browse(deck.name)} />}
            onClick={() => void start(deck.name)}
          />
        ))}
      </Card>
    </section>
  );
}

/** Today's work, decks and history. */
export function Overview() {
  const overview = useStudyStore((s) => s.overview);
  const error = useStudyStore((s) => s.error);

  if (error) {
    return (
      <div className="study-error" role="alert">
        <p>{error}</p>
        <Button onClick={() => void useStudyStore.getState().refresh()}>Try again</Button>
      </div>
    );
  }
  if (!overview) return <Spinner label="Reading your notes" />;
  if (overview.total_cards === 0) return <Empty />;

  const next = overview.total_due === 0 ? overview.forecast.slice(1).find((d) => d.count > 0) : undefined;

  return (
    <div className="study-overview view-body-inner">
      <Card className="study-hero" padding="lg">
        <div>
          <p className="study-hero-count tabular">{overview.total_due}</p>
          <p>{overview.total_due === 0 ? "All done for today" : `card${overview.total_due === 1 ? "" : "s"} due today`}</p>
          <p className="study-muted">
            {next
              ? `Next: ${next.count} card${next.count === 1 ? "" : "s"} on ${weekday(next.day)}`
              : `${overview.new_today} new · ${overview.learning} learning · ${overview.due} review`}
          </p>
        </div>
        <div className="study-hero-side">
          <Button
            variant="primary"
            iconLeft={<Play size={14} />}
            disabled={overview.total_due === 0}
            onClick={() => void useStudyStore.getState().start(null)}
          >
            Study now
          </Button>
          <p className="study-muted">
            <Flame size={14} aria-hidden="true" /> {overview.streak} day streak · {overview.reviews_today} reviews today
          </p>
        </div>
      </Card>
      <Decks overview={overview} />
      <div className="study-charts">
        <section>
          <div className="study-section-head">
            <h2>Next 7 days</h2>
          </div>
          <Card>
            <Forecast days={overview.forecast} />
          </Card>
        </section>
        <section>
          <div className="study-section-head">
            <h2>Last 12 weeks</h2>
          </div>
          <Card>
            <Heatmap days={overview.heatmap} />
          </Card>
        </section>
      </div>
    </div>
  );
}
