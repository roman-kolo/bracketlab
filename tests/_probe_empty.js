import { buildBracket } from '../js/bracket.js';

for (let n = 2; n <= 32; n += 1) {
  const participants = Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Игрок ${i + 1}`,
    tag: `P${i + 1}`,
    seed: i + 1
  }));
  const bracket = buildBracket(participants);
  const first = bracket.matches.filter((m) => m.round === 0);
  const emptyPairs = first.filter((m) => !m.p1 && !m.p2);
  const singles = first.filter((m) => (!m.p1 && m.p2) || (m.p1 && !m.p2));
  const emptiesAny = bracket.matches.filter((m) => m.status === 'empty');

  if (emptyPairs.length || emptiesAny.length) {
    console.log(
      `n=${n} size=${bracket.size} firstRound=${first.length} ` +
      `emptyPairs=${emptyPairs.length} singles=${singles.length} emptyStatus=${emptiesAny.length}`
    );
    for (const m of emptyPairs) console.log(`   парный пустой матч: round=${m.round} slot=${m.slot}`);
  }
}
console.log('probe finished');
