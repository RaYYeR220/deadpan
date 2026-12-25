import Link from 'next/link';

export const REPO = 'https://github.com/RaYYeR220/deadpan';
export function Nav({ play }: { play?: boolean }) {
  return (
    <nav className={play ? 'solid' : ''}>
      <Link className="brand" href="/">Deadpan</Link>
      <div><Link href="/#results">Results</Link><Link href="/#bugs">The 24 bugs</Link>{play ? <a href={REPO}>Code</a> : <Link href="/play">Start a round</Link>}</div>
    </nav>
  );
}
export function Footer() {
  return (
    <footer>
      <p><a href={REPO}>Code and raw results</a><a href={`${REPO}/blob/main/results/PROTOCOL.md`}>Rules fixed before the final runs</a></p>
      <p>Travellers, seats and messages are made up. Timetable: transport.opendata.ch. Map: Natural Earth and Terrain Tiles.</p>
    </footer>
  );
}
