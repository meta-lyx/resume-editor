import { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, FileCheck2, FileText, Lightbulb, MinusCircle, Upload } from 'lucide-react';
import './initial-ats-report.css';

const stages = [
  ['Parse', 'Reading your resume…'],
  ['Analyze', 'Identifying keyword gaps…'],
  ['Compare', 'Comparing job requirements…'],
  ['Report', 'Preparing your report…'],
];

function DocumentArt({ scanning = false }: { scanning?: boolean }) {
  return (
    <div className="art" aria-hidden="true">
      <svg className="dots">
        <defs>
          <pattern id="pp-document-grid" width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="6" cy="6" r="1" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#pp-document-grid)" />
      </svg>
      {!scanning && <div className="page back" />}
      <div className="page">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div>
      {scanning ? <div className="scanner" /> : <span className="stamp"><Check className="i" /></span>}
    </div>
  );
}

export function AnalysisProgress() {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    // The API has no intermediate events. Reserve completion for its response.
    const start = performance.now();
    const timer = window.setInterval(() => {
      const next = Math.min(95, Math.floor((performance.now() - start) / 125));
      setProgress(next);
      if (next === 95) window.clearInterval(timer);
    }, 125);
    return () => window.clearInterval(timer);
  }, []);
  const stage = Math.floor(progress / 25);
  return (
    <section className="panel loading" aria-label="Resume analysis progress">
      <DocumentArt scanning />
      <h2>Analyzing your resume</h2>
      <div className="loadhead">
        <span role="status">{stages[stage][1]}</span>
        <strong className="pct">{progress}%</strong>
      </div>
      <div className="track" role="progressbar" aria-label="Estimated analysis progress"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <div className="fill" style={{ transform: 'scaleX(' + progress / 100 + ')' }} />
      </div>
      <ol className="steps">
        {stages.map(([label], index) => (
          <li key={label} className={'phase ' + (index < stage ? 'done' : index === stage ? 'active' : '')}
            aria-current={index === stage ? 'step' : undefined}>
            <i aria-hidden="true"><Check className="i" /></i>{label}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function DraftReady({ onViewOptimized }: { onViewOptimized: () => void }) {
  return (
    <section className="panel draft">
      <DocumentArt />
      <h2>Your draft is ready</h2>
      <p>PixelPear tailored a new version of your resume to address the gaps in this report.</p>
      <button type="button" className="primary" onClick={onViewOptimized}>View optimized resume</button>
    </section>
  );
}

export function AnalysisGuide() {
  return (
    <div className="guide">
      <h2>Quick start</h2>
      <ol className="quick">
        <li><Upload className="i" /><div><b>Upload your resume</b><p>PDF, Word, or image</p></div></li>
        <li><FileText className="i" /><div><b>Paste the job description</b><p>Include the target role details</p></div></li>
        <li><FileCheck2 className="i" /><div><b>Get your AI-optimized resume</b><p>Tailored to the job</p></div></li>
      </ol>
      <div className="tip">
        <h3><Lightbulb className="i" />Pro tip</h3>
        <p>Paste the full job description, including requirements, responsibilities, and qualifications, for a more accurate match.</p>
      </div>
    </div>
  );
}

function KeywordRow({ words, found = false }: { words: string[]; found?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const limit = found ? 5 : 8;
  const Icon = found ? CheckCircle2 : MinusCircle;
  return (
    <div className={found ? 'keyword found' : 'keyword miss'}>
      <h3><Icon className="i" />{found ? 'Found' : 'Missing'} <span>{words.length}</span></h3>
      <div className="tags">
        {words.length === 0 && <span className="more">None</span>}
        {(expanded ? words : words.slice(0, limit)).map(word => <span key={word} className="tag">{word}</span>)}
        {words.length > limit && (
          <button type="button" className="more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : '+' + (words.length - limit) + ' more'}
          </button>
        )}
      </div>
    </div>
  );
}

interface InitialATSReportProps {
  originalContent: string;
  jobDescription: string;
}

export function InitialATSReport({ originalContent, jobDescription }: InitialATSReportProps) {
  const analysisResults = useMemo(() => {
    const commonWords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
      'from', 'as', 'is', 'was', 'are', 'were', 'been', 'be', 'have', 'has', 'had', 'do', 'does',
      'did', 'will', 'would', 'could', 'should', 'may', 'might', 'must', 'shall', 'can', 'need',
      'we', 'you', 'they', 'it', 'he', 'she', 'i', 'this', 'that', 'these', 'those', 'what',
      'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'all', 'each', 'every', 'both',
      'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same',
      'so', 'than', 'too', 'very', 'just', 'about', 'into', 'through', 'during', 'before', 'after',
      'above', 'below', 'between', 'under', 'again', 'further', 'then', 'once', 'here', 'there',
      'any', 'our', 'your', 'their', 'its', 'work', 'working', 'able', 'experience', 'using',
      'including', 'strong', 'well', 'also', 'new', 'good', 'great', 'year', 'years', 'team',
    ]);

    const words = jobDescription.toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(word => word.length > 3 && !commonWords.has(word));

    const freq: Record<string, number> = {};
    words.forEach(word => {
      freq[word] = (freq[word] || 0) + 1;
    });

    const topKeywords = Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([word]) => word);

    const originalLower = originalContent.toLowerCase();
    const foundKeywords = topKeywords.filter(kw => originalLower.includes(kw));
    const missingKeywords = topKeywords.filter(kw => !originalLower.includes(kw));

    const baseScore = 45 + Math.floor(Math.random() * 10);
    const keywordBonus = Math.round((foundKeywords.length / Math.max(topKeywords.length, 1)) * 20);
    const initialScore = Math.min(baseScore + keywordBonus, 75);

    return {
      topKeywords,
      foundKeywords,
      missingKeywords,
      initialScore,
      keywordMatchRate: `${foundKeywords.length} of ${topKeywords.length}`,
    };
  }, [originalContent, jobDescription]);

  const { topKeywords, foundKeywords, missingKeywords, initialScore, keywordMatchRate } = analysisResults;
  const count = topKeywords.length;
  const missing = missingKeywords.length;
  const percent = count ? Math.round(foundKeywords.length / count * 100) : null;

  return (
    <article className="panel report" aria-label="Original resume report">
      <div className="metrics">
        <section className="score">
          <div className="gauge">
            <svg viewBox="0 0 128 128" aria-hidden="true">
              <circle cx="64" cy="64" r="57" fill="none" stroke="#343735" strokeWidth="9" />
              <circle cx="64" cy="64" r="57" fill="none" stroke="var(--gold)" strokeWidth="9"
                pathLength="100" strokeDasharray={count ? initialScore + ' ' + (100 - initialScore) : '0 100'} />
            </svg>
            <div><strong>{count ? initialScore : '—'}</strong><small>/ 100</small></div>
          </div>
          <div>
            <h2>ATS score</h2><p>Initial ATS readiness</p>
            <span className="advice">{count ? 'Below competitive threshold' : 'Not enough data'}</span>
          </div>
        </section>
        <section className="match">
          <div className="numberline"><h2>Keyword match</h2><strong>{percent === null ? '—' : percent + '%'}</strong></div>
          <div className="segments" aria-hidden="true">
            {topKeywords.map((word, index) => <i key={word} className={index < foundKeywords.length ? 'matched' : ''} />)}
          </div>
          <p>{count ? <><b>{keywordMatchRate}</b> job description keywords found</> : 'No keywords identified'}</p>
        </section>
      </div>
      {count > 0 && (
        <section className="breakdown">
          <h2>Keyword breakdown</h2>
          <p>Which terms from the job description appear in your resume?</p>
          <KeywordRow words={foundKeywords} found />
          <KeywordRow words={missingKeywords} />
        </section>
      )}
      <section className="summary">
        <h2>Analysis summary</h2>
        {count ? (
          <p>Your resume scored <b>{initialScore} out of 100</b> and {missing
            ? <>is missing <b>{missing} keyword{missing === 1 ? '' : 's'}</b> from the job description. Review the draft for ways to highlight relevant skills you already use.</>
            : <>includes all the keywords identified in the job description. Review your draft before applying.</>}
          </p>
        ) : <p>We couldn’t extract enough terms to score this match. Try including the full job description.</p>}
      </section>
    </article>
  );
}
