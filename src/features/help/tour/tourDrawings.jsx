/**
 * Tur gösterimlerinin çizimleri. Her biri tek bir işin sonucunu gösterir ve gerçek veriye dokunmaz.
 *
 * Öğeler son durumlarıyla çizilir; hareket yalnızca başlangıcı tanımlar. Animasyon kapalıyken de doğru sonuç görünür.
 */
const wait = (seconds, from) => ({ '--d': `${seconds}s`, ...(from && { '--from': from }) });
const Bar = ({ x, y, width, height = 6, ...rest }) => <rect x={x} y={y} width={width} height={height} rx={Math.min(3, height / 2)} {...rest} />;
const Tick = ({ x, y, ...rest }) => <path className="demo-tick" pathLength="1" d={`M${x} ${y}l2.600 2.800l5-5.800`} {...rest} />;

const ROWS = [
  { width: 84, mark: true, sorted: 1 },
  { width: 52, sorted: 3 },
  { width: 104, sorted: 0 },
  { width: 68, mark: true, sorted: 2 },
  { width: 38, sorted: 4 }
];
const STEP = 15;
const MARKED = ROWS.map((row, index) => index).filter((index) => ROWS[index].mark);

const table = (label, { move = () => 0, checks = false } = {}) => ({
  label,
  Drawing: () => (
    <>
      <g className="demo-head">{[14, 128, 182].map((x, column) => <Bar key={x} className={`demo-column-${column}`} x={x} y={4} width={[40, 26, 30][column]} height={7} />)}</g>
      {checks && <g className="demo-in" style={wait(1.9)}><rect className="demo-full" width="228" height="17" rx="3" /><text className="demo-dark" x="14" y="12">3 görev seçildi</text></g>}
      <path className="demo-rule" d="M0 18.500H228" />
      {ROWS.map((row, index) => {
        const shift = move(row, index);
        return (
          <g key={row.width} className={shift == null ? 'demo-out' : 'demo-row'} style={{ '--d': `${1.1 + index * .05}s`, '--shift': `${(shift ?? 0) * STEP}px` }}>
            {checks && <rect className={index < 3 ? 'demo-check is-on' : 'demo-check'} style={{ '--i': index }} x="1" y={27 + index * STEP} width="8" height="8" rx="2" />}
            <Bar x={14} y={28 + index * STEP} width={row.width} />
            <Bar className={`demo-column-1${row.mark ? ' is-marked' : ''}`} x={128} y={27 + index * STEP} width={26} height={8} />
            <Bar className="demo-column-2" x={182} y={28 + index * STEP} width={30} />
          </g>
        );
      })}
    </>
  )
});

const Card = ({ x, y, from, late = .9 }) => (
  <g className={from && 'demo-move'} style={from && wait(late, from)}>
    <rect className="demo-soft" x={x} y={y} width="70" height="22" rx="3" />
    <Bar x={x + 8} y={y + 8} width={42} />
  </g>
);

const LOAD = [
  { y: 14, cells: [2, 4, 3, 1, 1, 2], was: 5 },
  { y: 58, cells: [1, 2, 2, 1, 0, 1], was: 1 }
];
const WAVE = [5, 9, 14, 22, 16, 27, 30, 21, 12, 7, 15, 26, 31, 24, 18, 28, 20, 11, 6, 13, 23, 29, 19, 25, 15, 8, 12, 5];
const DEADLINE = 'M0-7L7 0L0 7L-7 0Z';

export const TOUR_DRAWINGS = Object.freeze({
  suz: table('Süzünce eşleşmeyen satırlar çekilir, eşleşenler alt alta gelir.', { move: (row, index) => (row.mark ? MARKED.indexOf(index) - index : null) }),
  sirala: table('Sıralayınca satırlar yer değiştirir, hiçbiri kaybolmaz.', { move: (row, index) => row.sorted - index }),
  sutun: table('Sütun taşınınca satırların sırası değişmez.'),
  sec: table('Satırlar seçilince işlem şeridi açılır.', { checks: true }),

  kart: {
    label: 'Kart Devam ediyor sütununa taşınınca görevin durumu da değişir.',
    Drawing: () => (
      <>
        {['Yapılacak', 'Devam ediyor', 'Tamamlandı'].map((name, index) => <text key={name} x={index * 79} y="9">{name}</text>)}
        <path className="demo-rule" d="M0 17.500H70M79 17.500H149M158 17.500H228" />
        <Card x={0} y={25} from="translateY(28px)" late={1.2} /><Card x={0} y={53} from="translateY(28px)" late={1.2} />
        <Card x={79} y={25} /><Card x={158} y={25} /><Card x={158} y={53} />
        <g className="demo-move" style={wait(.9, 'translate(-79px, -28px)')}><rect className="demo-full" x="79" y="53" width="70" height="22" rx="3" /><rect className="is-marked" x="79" y="53" width="4" height="22" rx="2" /><rect className="demo-shade" x="90" y="61" width="42" height="6" rx="3" /></g>
      </>
    )
  },
  bag: {
    label: 'Öncül uzayınca ardıl işle ilişkisi bozulur ve işaretlenir. Ardılın tarihi kendiliğinden değişmez.',
    Drawing: () => (
      <>
        <path className="demo-link demo-out" style={wait(1.2)} d="M68 15h8v35h6" />
        <g className="demo-grow" style={wait(1, 'scaleX(.62)')}><Bar className="demo-strong" x={8} y={10} width={98} height={10} /></g>
        <Bar x={84} y={45} width={62} height={10} />
        <Bar x={166} y={80} width={54} height={10} />
        <path className="demo-link" d="M146 50h8v35h12" />
        <path className="demo-link is-broken demo-trace" pathLength="1" style={wait(1.9)} d="M106 15h8v17H74v18h10" />
        <circle className="is-marked demo-in" style={wait(2.4)} cx="84" cy="50" r="4" />
      </>
    )
  },
  kritik: {
    label: 'Kritik yoldaki işler art arda bağlıdır ve proje bitişini belirler. Öteki işin bitişe kadar payı vardır.',
    Drawing: () => (
      <>
        <path className="demo-link" d="M62 15h6v24h8M62 15h6v48h8M150 63h6v22h8" />
        <Bar x={76} y={34} width={40} height={10} />
        <path className="demo-slack demo-in" style={wait(2.5)} d="M120 39H156" />
        {[[6, 10, 56, .8], [76, 58, 74, 1.3], [164, 80, 56, 1.8]].map(([x, y, width, late]) => <Bar key={x} className="is-marked demo-tint" style={wait(late)} x={x} y={y} width={width} height={10} />)}
        <path className="demo-finish demo-trace" pathLength="1" style={wait(2.1)} d="M224 96V4" />
      </>
    )
  },
  yuk: {
    label: 'Dolu haftadaki bir iş yükü az olan kişiye geçince iki haftanın sayısı da değişir.',
    Drawing: () => (
      <>
        {LOAD.map(({ y, cells, was }, row) => (
          <g key={y}>
            <circle className="demo-soft" cx="13" cy={y + 13} r="10" />
            {cells.map((count, index) => (
              <g key={index}>
                <rect className="demo-cell" style={{ '--load': count }} x={38 + index * 32} y={y} width="28" height="26" rx="3" />
                {index === 1 && <text className="demo-count demo-out" style={wait(row ? 2 : 1)} x={52 + index * 32} y={y + 17}>{was}</text>}
                <text className={index === 1 ? 'demo-count demo-in' : 'demo-count'} style={index === 1 ? wait(row ? 2.1 : 1.1) : undefined} x={52 + index * 32} y={y + 17}>{count || ''}</text>
              </g>
            ))}
          </g>
        ))}
        <circle className="is-marked demo-pass" style={wait(1)} cx="84" cy="49" r="5" />
      </>
    )
  },
  ongoru: {
    label: 'Bugüne kadarki açık iş çizilidir; ileriye doğru tahmin açılan bir aralık olur.',
    Drawing: () => (
      <>
        <path className="demo-rule" d="M0 92.500H228" />
        <path className="demo-line demo-trace" pathLength="1" style={wait(.5)} d="M0 74L20 66L40 70L60 54L80 50L100 42" />
        <path className="demo-slack" d="M100 92V6" /><text x="92" y="14" textAnchor="end">Bugün</text>
        <g className="demo-wipe" style={wait(1.4)}><path className="demo-soft" d="M100 42L140 24L180 14L222 8V76L180 68L140 58Z" /><path className="demo-soft" d="M100 42L140 33L180 28L222 24V56L180 52L140 50Z" /><path className="demo-line is-guess" d="M100 42L140 41L180 39L222 38" /></g>
      </>
    )
  },
  soru: {
    label: 'Belirsiz soru; yer, zaman ve istenen bilgi eklenince netleşir.',
    Drawing: () => (
      <>
        <text className="demo-vague" x="0" y="14">“Nasıl gidiyor?”</text>
        {[['Nerede', 'MRG-204 projesinde'], ['Ne zaman', 'bu hafta'], ['Ne', 'geciken işler ve sorumluları']].map(([part, words], index) => (
          <g key={part} className="demo-in" style={wait(.8 + index * .55)}><text x="0" y={42 + index * 23}>{part}</text><text className="demo-answer" x="60" y={42 + index * 23}>{words}</text></g>
        ))}
      </>
    )
  },
  ses: {
    label: 'Konuşma yazıya döner. Metni siz düzeltir, siz gönderirsiniz.',
    Drawing: () => (
      <>
        {WAVE.map((height, index) => <rect key={index} className="demo-strong demo-rise" style={wait(.3 + index * .045)} x={index * 8} y={22 - height / 2} width="3" height={height} rx="1.5" />)}
        <rect className="demo-soft" x="0" y="54" width="228" height="34" rx="6" />
        <text className="demo-answer demo-wipe" style={wait(1.9)} x="10" y="75">Bu hafta biten işler</text>
        <path className="demo-mend demo-trace" pathLength="1" style={wait(2.6)} d="M57 80H84" />
        <circle className="demo-full demo-in" style={wait(2.9)} cx="210" cy="71" r="10" /><path className="demo-arrow demo-in" style={wait(2.9)} d="M210 76v-9m-4 3.800l4-4l4 4" />
      </>
    )
  },
  agac: {
    label: 'Dal açılınca altındaki işler görünür, sonraki dal aşağı iner.',
    Drawing: () => (
      <>
        <path className="demo-arrow is-light demo-turn" style={wait(.9)} d="M3 9l4 4l4-4" />
        <Bar className="demo-strong" x={20} y={8} width={92} height={7} /><Bar className="demo-strong" x={186} y={8} width={28} height={7} />
        {[[74, 20], [98, 30], [58, 14]].map(([width, count], index) => (
          <g key={width} className="demo-in" style={wait(1.15 + index * .12)}><path className="demo-link" d={`M7 ${22 + index * 19}v${index ? 19 : 11}h20`} /><Bar x={38} y={30 + index * 19} width={width} /><Bar x={186} y={30 + index * 19} width={count} /></g>
        ))}
        <g className="demo-move" style={wait(.9, 'translateY(-57px)')}><path className="demo-arrow is-light" d="M5 84l4 4l-4 4" /><Bar className="demo-strong" x={20} y={85} width={70} height={7} /><Bar className="demo-strong" x={186} y={85} width={22} height={7} /></g>
      </>
    )
  },
  ilerleme: {
    label: 'Devam ediyor gerçekleşen başlangıcı, Tamamlandı gerçekleşen bitişi yazar ve ilerlemeyi yüzde yüz yapar.',
    Drawing: () => (
      <>
        <rect className="demo-soft" width="228" height="26" rx="5" />
        <rect className="demo-full demo-stage" x="154" y="2" width="72" height="22" rx="4" />
        {['Yapılacak', 'Devam ediyor', 'Tamamlandı'].map((name, index) => <text key={name} className={index === 2 ? 'demo-mid demo-chosen' : 'demo-mid'} x={38 + index * 76} y="17">{name}</text>)}
        <rect className="demo-soft" y="44" width="228" height="8" rx="4" /><rect className="is-marked demo-grow" style={wait(1.1, 'scaleX(0)')} y="44" width="228" height="8" rx="4" />
        <g className="demo-in" style={wait(1.3)}><Tick x={1} y={79} /><text x="14" y="83">Başlangıç yazıldı</text></g>
        <g className="demo-in" style={wait(2.4)}><Tick x={137} y={79} /><text x="150" y="83">Bitiş yazıldı</text></g>
      </>
    )
  },
  termin: {
    label: 'İstenen tarih, onaylanana kadar yalnızca öneridir. Onaylanınca termin taşınır.',
    Drawing: () => (
      <>
        <path className="demo-rule" d="M0 58.500H228" />
        <path className="demo-slack demo-trace" style={wait(.6)} d="M58 46C82 16 146 16 168 44" />
        <path className="demo-hollow" transform="translate(56 58)" d={DEADLINE} /><text className="demo-mid" x="56" y="82">Termin</text>
        <path className="demo-hollow demo-in" style={wait(1.1)} d="M170 51L177 58L170 65L163 58Z" /><text className="demo-mid demo-in" style={wait(1.1)} x="170" y="82">Öneri</text>
        <g className="demo-in" style={wait(1.9)}><Tick x={88} y={11} /><text x="102" y="15">Onaylandı</text></g>
        <g className="demo-move" style={wait(2.4, 'translateX(-114px)')}><path className="is-marked" transform="translate(170 58)" d={DEADLINE} /></g>
      </>
    )
  },
  duzen: {
    label: 'Bileşen sürüklenince ötekiler ona yer açar.',
    Drawing: () => (
      <>
        {[[118, 4, 110], [78, 54, 150]].map(([x, y, width]) => <g key={x}><rect className="demo-soft" x={x} y={y} width={width} height="42" rx="4" /><Bar x={x + 10} y={y + 9} width={34} /></g>)}
        <g className="demo-move" style={wait(1.1, 'translateY(-50px)')}><rect className="demo-soft" x="0" y="54" width="70" height="42" rx="4" /><Bar x={10} y={63} width={30} /></g>
        <g className="demo-move" style={wait(.9, 'translateY(50px)')}><rect className="demo-full" x="0" y="4" width="70" height="42" rx="4" /><rect className="is-marked" x="10" y="13" width="30" height="6" rx="3" /><path className="demo-shade" d="M10 38V31H18V38ZM22 38V26H30V38ZM34 38V29H42V38Z" /></g>
      </>
    )
  },
  gun: {
    label: 'Güne basınca sığmayan işler de listelenir.',
    Drawing: () => (
      <>
        <rect className="demo-soft" x="0" y="12" width="76" height="76" rx="4" /><text className="demo-answer" x="9" y="29">14</text>
        <Bar x={9} y={40} width={56} height={9} /><Bar x={9} y={54} width={56} height={9} /><text x="9" y="80">+3</text>
        <path className="demo-slack demo-trace" style={wait(.7)} d="M80 50H98" />
        <g className="demo-wipe" style={wait(1)}><rect className="demo-full" x="102" y="4" width="126" height="92" rx="5" />{[62, 88, 74, 96, 54].map((width, index) => <rect key={width} className={index < 2 ? 'demo-shade' : 'is-marked'} x="114" y={16 + index * 15} width={width} height="7" rx="3" />)}</g>
      </>
    )
  },
  rapor: {
    label: 'Bölümler tek tek incelenir. Onaydan sonra Word belgesi indirilebilir.',
    Drawing: () => (
      <>
        {[96, 74, 108].map((width, index) => <g key={width}><Tick className="demo-tick demo-trace" style={wait(.7 + index * .5)} x={1} y={20 + index * 28} /><Bar className="demo-strong" x={18} y={12 + index * 28} width={width * .6} /><Bar x={18} y={22 + index * 28} width={width} /></g>)}
        <path className="demo-slack demo-trace" style={wait(2.3)} d="M138 46H158" />
        <g className="demo-in" style={wait(2.6)}><path className="demo-full" d="M170 12H202L218 28V84H170Z" /><path className="is-marked" d="M202 12V28H218Z" /><text className="demo-dark demo-mid" x="194" y="62">Word</text></g>
      </>
    )
  }
});
