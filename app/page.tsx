import Hero from '../components/Hero.tsx';
import { Footer, Nav } from '../components/Nav.tsx';
import Results from '../components/Results.tsx';
import { bugs, totals } from '../lib/results.ts';

export default function Page() {
  return <><Nav /><main><Hero broken={totals.broken} red={totals.red} /><Results bugs={bugs} t={totals} /></main><Footer /></>;
}
