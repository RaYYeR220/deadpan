import type { Metadata } from 'next';
import { Nav } from '../../components/Nav.tsx';
import Round from '../../components/Round.tsx';
import { FAULTS } from '../../lib/faults.ts';

export const metadata: Metadata = { title: 'A round of Deadpan' };
export default function Page() {
  return <><Nav play /><Round bugs={FAULTS.map(({ id, title }) => ({ id, title }))} /></>;
}
