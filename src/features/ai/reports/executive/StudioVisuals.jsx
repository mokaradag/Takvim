'use client';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { HEPT_PATHS, StatusIcon } from '../../../../components/ui';
import { Icons } from '../../../../components/icons';
import { richTextBlockText, wordDiff } from '../../../../domain/ai/report/reportRichText.js';
import { useReducedMotion } from '../../../../hooks/useReducedMotion.js';
import { PopoversSuspended } from '../../../../hooks/useModalFocusTrap.js';
import { appZoom } from '../../../../lib/zoom.js';
import { claimFlagLayout, claimFlagsByBlock, claimPhraseRange } from './studioTextSearch.js';
import { formatApprovalTime } from './studioModel.js';

/**
 * Stüdyonun ortak görsel bileşenleri. Kapak minyatürü kurumsal kapak SVG'siyle aynı bandı, yedigen yollarını, dönüşümünü
 * ve palet renklerini kullanır (`HEPT_PATHS`, `matrix(0.5865,0,0,0.5865,218.211,95.29)`); resmî logo çizilmez. Korumalı
 * bloklar yalnızca sunucunun sunum modelini gösterir: istemci sayı hesaplamaz, bilinmeyen değeri sıfır yazmaz.
 */

// Kapak ölçüleri milimetredir ve Word kapağıyla aynıdır.
const COVER = Object.freeze({ sol: 25.4, bant: 177.4, cizgi: 1.6, metin: 119.6, tam: 159.2, sutun: 48.8, adim: 55.2 });
const COVER_INKS = Object.freeze({
  koyu: { band: '#003087', kicker: '#FFBBA6', title: '#FFFFFF', subtitle: '#CCD6E7', period: '#FFFFFF', teal: '#6AADB3' },
  acik: { band: '#E6EAF3', kicker: '#B8400F', title: '#003087', subtitle: '#595959', period: '#003087', teal: '#077780' }
});
const COVER_ORANGE = '#FF5620';
const COVER_TITLE_FITS = Object.freeze([{ size: 11.3, chars: 24, lines: 3 }, { size: 8.5, chars: 33, lines: 4 }, { size: 6, chars: 46, lines: 5 }]);
export const REPORT_TYPE_COVER_LABELS = Object.freeze({ haftalik: 'Haftalık Faaliyet Raporu', aylik: 'Aylık Faaliyet Raporu', ozel: 'Dönemsel Faaliyet Raporu' });
export const DEFAULT_REPORT_TITLE = 'Yönetici Değerlendirmesi ve Dönem Özeti';

/** Metni en çok `max` satıra böler; sığmayan metnin son satırı üç nokta ile biter. */
function coverLines(text, chars, max) {
  const wrapped = wrapWords(text, chars);
  const lines = wrapped.slice(0, max);
  if (wrapped.length > max) lines[max - 1] = truncate(`${lines[max - 1]}…`, chars);
  return lines;
}

/** A4 kapak minyatürü (lacivert ya da açık bant); metinler yalnızca yerleşimi temsil eder. */
export function CoverPreview({ variant = 'koyu', reportType = 'haftalik', title = '', subtitle = '', period = '', unit = '', preparer = '', prepared = '', size = 'md', decorative = false, visible = true }) {
  const ink = COVER_INKS[variant] ?? COVER_INKS.koyu;
  const shownTitle = title.trim() || DEFAULT_REPORT_TITLE;
  const fit = COVER_TITLE_FITS.find(({ chars, lines }) => wrapWords(shownTitle, chars).length <= lines) ?? COVER_TITLE_FITS.at(-1);
  const titleLines = coverLines(shownTitle, fit.chars, fit.lines);
  const subtitleLines = subtitle?.trim() ? coverLines(subtitle.trim(), 48, 2) : [];
  const titleBase = subtitleLines.length ? 125.1 - (subtitleLines.length - 1) * 5.6 : 133.1;
  const titleStep = fit.size * 1.22;
  const unitRow = unit ? 18.8 : 0;
  const coverRef = useRef(null);
  useLayoutEffect(() => {
    const cover = coverRef.current;
    if (!cover || !visible) return undefined;
    let active = true;
    const fitLines = () => {
      if (!active) return;
      for (const line of cover.querySelectorAll('[data-fit-cover]')) {
        // Gizli SVG sıfır genişlik bildirir. Son geçerli ölçeği bu ölçümle silme.
        if (line.hasAttribute('textLength') && !line.getComputedTextLength?.()) continue;
        line.removeAttribute('textLength');
        const width = Number(line.dataset.fitCover);
        if (line.getComputedTextLength?.() > width) line.setAttribute('textLength', width);
      }
    };
    fitLines();
    void cover.ownerDocument.fonts?.ready.then(fitLines);
    return () => { active = false; };
  }, [visible, shownTitle, subtitle, period, unit, preparer, prepared]);
  const detail = ([label, value, width], x, y) => <g key={label} transform={`translate(${x} ${y})`}>
    <rect width={width} height="0.3" fill="#CCD6E7" />
    <text y="5.4" fontSize="3.5" fill="#595959">{label}</text>
    <text y="11.2" fontSize="4.6" fontWeight="700" fill="#1A1A1A" data-fit-cover={width} lengthAdjust="spacingAndGlyphs">{truncate(value, width > COVER.sutun ? 80 : 26)}</text>
  </g>;
  const descId = useId();
  const coverDesc = decorative ? '' : [
    subtitle?.trim() ? `Alt başlık: ${subtitle.trim()}` : null,
    period ? `Dönem: ${period}` : null,
    unit?.trim() ? `Birim: ${unit.trim()}` : null,
    preparer?.trim() ? `Hazırlayan: ${preparer.trim()}` : null,
    prepared?.trim() ? `Hazırlanma tarihi: ${prepared.trim()}` : null,
    'Sınıflandırma: Sektör İçi'
  ].filter(Boolean).join('. ');
  return <svg ref={coverRef} className={`ers-cover ers-cover-${size}`} viewBox="0 0 210 297" role={decorative ? 'presentation' : 'img'}
    aria-label={decorative ? undefined : `${variant === 'acik' ? 'Açık' : 'Lacivert'} kapak önizlemesi: ${shownTitle}`}
    aria-describedby={decorative ? undefined : descId} aria-hidden={decorative ? 'true' : undefined}>
    {!decorative && <desc id={descId}>{coverDesc}</desc>}
    <rect width="210" height={COVER.bant} fill={ink.band} />
    <g transform="matrix(0.5865,0,0,0.5865,218.211,95.29)" fill="none" strokeLinejoin="round" strokeWidth="1.4">
      {HEPT_PATHS.map((path, index) => <path key={index} d={path.d} stroke={path.tone === 'orange' ? COVER_ORANGE : ink.teal} />)}
    </g>
    <rect y={COVER.bant} width="210" height={297 - COVER.bant} fill="#FFFFFF" />
    <rect y={COVER.bant} width="210" height={COVER.cizgi} fill={COVER_ORANGE} />
    <g transform={`translate(${COVER.sol} 0)`}>
      <text y={titleBase - (titleLines.length - 1) * titleStep - fit.size - 4} fontSize="4.6" fontWeight="700" fill={ink.kicker}>{REPORT_TYPE_COVER_LABELS[reportType] ?? REPORT_TYPE_COVER_LABELS.haftalik}</text>
      {titleLines.map((line, index) => <text key={index} y={titleBase - (titleLines.length - 1 - index) * titleStep} fontSize={fit.size} fontWeight="700" fill={ink.title} data-fit-cover={COVER.metin} lengthAdjust="spacingAndGlyphs">{line}</text>)}
      {subtitleLines.map((line, index) => <text key={index} y={134.6 - (subtitleLines.length - 1 - index) * 5.6} fontSize="4.9" fill={ink.subtitle} data-fit-cover={COVER.metin} lengthAdjust="spacingAndGlyphs">{line}</text>)}
      {period && <text y="148.7" fontSize="7.06" fill={ink.period} data-fit-cover={COVER.metin} lengthAdjust="spacingAndGlyphs">{period}</text>}
      {unit && detail(['Birim / Müdürlük', unit, COVER.tam], 0, 197)}
      {[['Hazırlayan', preparer, COVER.sutun], ['Hazırlanma Tarihi', prepared, COVER.sutun], ['Sınıflandırma', 'Sektör İçi', COVER.sutun]]
        .map((item, index) => detail(item, index * COVER.adim, 197 + unitRow))}
    </g>
  </svg>;
}

function truncate(text, max) {
  const chars = Array.from(String(text ?? ''));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

function wrapWords(text, width) {
  const words = String(text).split(/\s+/u).filter(Boolean);
  const segments = words.flatMap((word) => {
    const chars = Array.from(word);
    return Array.from({ length: Math.ceil(chars.length / width) }, (_, index) => chars.slice(index * width, (index + 1) * width).join(''));
  });
  const lines = [];
  let current = '';
  for (const word of segments) {
    if (!current) current = word;
    else if (Array.from(current + ' ' + word).length <= width) current += ` ${word}`;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  return lines;
}

/** İşaretin özgün bölümü (`null`: belgenin geneli). Güncel konum çıkarılmaz. */
export function claimIssueSection(issue) {
  return issue.bolum ?? null;
}

/** Öne çıkan tespit alanı, alıntı alanın güncel metninde tek ve kesin bulunduğunda işaretlenir (görsel yardımcı). */
export function claimIssueHighlight(issue, text) {
  return issue.paragraf === 'one_cikan_tespit' && claimPhraseRange(text ?? '', issue.alinti) !== null;
}

/** İşaretleri düzenleyici ve salt okunur gösterim için süsleme kayıtlarına çevirir (yalnızca paragraf işaretleri). */
export function claimIssueFlags(issues) {
  return (issues ?? []).filter((issue) => Number.isSafeInteger(issue.paragraf)).map((issue) => ({
    kimlik: issue.kimlik, metin: issue.paragrafMetni ?? null, alinti: issue.alinti ?? null, durum: issue.durum, aciklama: issue.metin
  }));
}

export function claimEvidenceCandidates(issues, included, evidenceById, allowedSources) {
  const ids = new Set(issues.flatMap((issue) => issue.kanitAdaylari ?? []));
  return [...ids].filter((id) => !included.includes(id)).map((id) => evidenceById.get(id)).filter((item) =>
    item && (item.tur !== 'kaynak' || !Array.isArray(allowedSources) || allowedSources.includes(item.kaynak)));
}

const ISSUE_STATE_LABELS = Object.freeze({ acik: 'Karar bekliyor', korundu: 'İncelendi, karar verildi' });
// 4I-E3B/C: bileşen sorunu aynı karar sözleşmesini kullanır; karar, bileşenin rapor dışında kaldığını kabul etmektir.
const COMPONENT_STATE_LABELS = Object.freeze({ acik: 'Karar bekliyor', korundu: 'Rapor dışında bırakılması onaylandı' });
const isComponentIssue = (issue) => issue.tur === 'bilesen';
export function issueGroupLabel(issues) {
  return issues.every(isComponentIssue) ? 'bileşen sorunları'
    : issues.some(isComponentIssue) ? 'doğrulanamayan ifadeler ve bileşen sorunları' : 'doğrulanamayan ifadeler';
}
const issueStateLabel = (issue) => (isComponentIssue(issue) ? COMPONENT_STATE_LABELS : ISSUE_STATE_LABELS)[issue.durum];
const ISSUE_TARGET = '[data-ers-sorun-hedef]';
const ISSUE_ID = /^S[1-9]\d{0,3}$/u;
const issueNumber = (issue) => issue.kimlik.slice(1);
const keptAt = (issue) => (issue.durum === 'korundu' && issue.korunmaAni ? ` · ${formatApprovalTime(issue.korunmaAni)}` : '');

/**
 * İşaretin karar düğmesi: açık kayıtta "İnceledim, kararımı verdim", kararı verilmiş kayıtta "Kararı geri al"; salt
 * okunurda yok. Karar yöneticinin editoryal inceleme beyanıdır; sunucu ifadenin doğruluğunu doğrulamaz.
 */
function IssueDecisionButton({ issue, readOnly, saved, onKeep, primary = false }) {
  const [waiting, setWaiting] = useState(false);
  if (readOnly) return null;
  const kept = issue.durum === 'korundu';
  const disabled = !saved || waiting;
  const label = kept ? 'Kararı geri al' : isComponentIssue(issue) ? 'Bileşensiz devam et' : 'İnceledim, kararımı verdim';
  const decide = async () => {
    if (disabled) return;
    setWaiting(true);
    try {
      await onKeep(issue.kimlik, !kept);
    } finally {
      setWaiting(false);
    }
  };
  return <button type="button" className={`btn sm${kept ? ' ghost' : primary ? ' primary' : ''}`} aria-disabled={disabled} aria-label={label + ' — İşaret ' + issueNumber(issue)}
    title={saved ? undefined : 'Önce bekleyen düzenleme kaydedilmeli.'} onClick={decide}>{label}</button>;
}

/**
 * Doğrulanamayan iddia kayıtları: Türkçe açıklama, model alıntısı, özgün bağlam, durum ve yöneticinin kararı. Metin
 * düzenlemesi işareti kapatmaz; her kayıt onaydan önce yöneticinin açık inceleme kararını gerektirir.
 * `onShow` ifadenin metindeki işaretini bulamazsa `false` döner; kayıt listede açık kalır ve bu durum belirtilir.
 */
export function ClaimIssueList({ issues, label, readOnly, saved, onKeep, onShow = null, canShow = () => true }) {
  const [unlocated, setUnlocated] = useState(() => new Set());
  if (!issues.length) return null;
  const open = issues.filter((issue) => issue.durum === 'acik').length;
  const openComponents = issues.filter((issue) => issue.durum === 'acik' && isComponentIssue(issue)).length;
  const openClaims = open - openComponents;
  const group = issueGroupLabel(issues);
  const show = (issue, trigger) => {
    const found = onShow(issue, trigger) !== false;
    setUnlocated((previous) => {
      if (found !== previous.has(issue.kimlik)) return previous;
      const next = new Set(previous);
      if (found) next.delete(issue.kimlik); else next.add(issue.kimlik);
      return next;
    });
  };
  return <div className={`ers-claim-issues${open ? ' has-open' : ''}`} role="group" aria-label={`${label}: ${group}`}>
    <p className="ers-claim-issues-head"><Icons.Alert size={13} aria-hidden="true" />
      {open
        ? [
          openClaims ? `${openClaims} ifadenin dayanağı doğrulanamadı. İfadeyi düzeltebilir, niteleyebilir, kaldırabilir ya da kanıtla karşılaştırıp koruyabilirsiniz; her durumda kararınızı açıkça onaylayın.` : '',
          openComponents ? `${openComponents} bileşen kaydı karar bekliyor. Bileşensiz devam etmek için her kaydı ayrı ayrı onaylayın.` : ''
        ].filter(Boolean).join(' ')
        : issues.some(isComponentIssue) ? 'İşaretli kayıtların tümü için inceleme kararı verildi.' : 'İşaretli ifadelerin tümü için inceleme kararı verildi.'}
    </p>
    {issues.some(isComponentIssue) && <p className="ers-hint">Belge içeriği değiştiğinde bileşen kararları yeniden alınır.</p>}
    <ul className="ers-claim-issue-list">
      {issues.map((issue) => <li key={issue.kimlik} className={`ers-claim-issue is-${issue.durum}${isComponentIssue(issue) ? ' is-component' : ''}`}>
        <span className="ers-claim-issue-no" aria-label={`İşaret ${issueNumber(issue)}`}>{issueNumber(issue)}</span>
        <div className="ers-claim-issue-body">
          {isComponentIssue(issue) && <span className="ers-claim-issue-kind"><Icons.Layers size={11} aria-hidden="true" /> Bileşen kaydı</span>}
          <p className="ers-claim-issue-text">{issue.metin}</p>
          {issue.alinti && <p className="ers-claim-issue-quote"><span>Modelin işaret ettiği özgün ifade:</span> “{issue.alinti}”</p>}
          {unlocated.has(issue.kimlik) && <p className="ers-claim-issue-quote" role="status">Son gösterme denemesinde ifade için güvenilir bir konum bulunamadı.{issue.durum === 'acik' && ' Kararınızı buradan verebilirsiniz.'}</p>}
          <div className="ers-claim-issue-actions">
            <span className="ers-claim-issue-state">{issueStateLabel(issue)}{keptAt(issue)}</span>
            {onShow && !isComponentIssue(issue) && canShow(issue) && claimIssueSection(issue) && <button type="button" className="btn sm ghost" aria-label={'Metinde göster — İşaret ' + issueNumber(issue)} onClick={(event) => show(issue, event.currentTarget)}><Icons.Search size={13} aria-hidden="true" /> Metinde göster</button>}
            <IssueDecisionButton issue={issue} readOnly={readOnly} saved={saved} onKeep={onKeep} />
          </div>
        </div>
      </li>)}
    </ul>
  </div>;
}

/** Kararı bekleyen işaret için yöneticinin yapabilecekleri. */
function IssueCardGuide() {
  return <div className="ers-issue-card-guide">
    <span>Ne yapabilirsiniz?</span>
    <ul>
      <li><strong>Düzeltin, niteleyin ya da kaldırın:</strong> metin düzenlemesi işareti kendiliğinden kapatmaz.</li>
      <li><strong>Kanıtla karşılaştırın:</strong> ifadeyi koruyacaksanız dayanağını inceleyin.</li>
      <li>Kararınızı “İnceledim, kararımı verdim” ile onaylayın.</li>
    </ul>
  </div>;
}

/**
 * İşaretli ifadenin zengin açıklama kartı: neden işaretlendiği, modelin alıntısı, yöneticinin yapabilecekleri ve karar
 * düğmeleri. Kart yalnızca Stüdyoda görünür; içeriği sunucunun sabit açıklamasıdır.
 */
export function ClaimIssueCard({ issue, total, readOnly, saved, onKeep, onEvidence = null, onClose, cardId, style, arrow, above, cardRef, onPointerEnter, onPointerLeave, onKeyDown }) {
  const kept = issue.durum === 'korundu';
  const titleId = `${cardId}-baslik`;
  const closeRef = useRef(null);
  const focused = useRef(null);
  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body) {
      closeRef.current?.focus({ preventScroll: true });
    }
  }, [readOnly, issue.durum]);
  return <div ref={cardRef} id={cardId} className={`rich-tip ers-issue-card is-${issue.durum}${above ? ' is-above' : ''}`} role="dialog" aria-modal="false"
    aria-labelledby={titleId} tabIndex={-1} style={style} onKeyDown={onKeyDown} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}
    onFocus={(event) => { focused.current = event.target; }}
    onBlur={(event) => { if (event.target.isConnected) focused.current = null; }}>
    <span className="ers-issue-card-arrow" style={{ left: arrow }} aria-hidden="true" />
    <div className="rich-tip-head">
      <span className="rich-tip-icon">{kept ? <Icons.Check size={14} aria-hidden="true" /> : <Icons.Alert size={14} aria-hidden="true" />}</span>
      <span className="rich-tip-title" id={titleId}>{kept ? 'İncelendi, karar verildi' : 'Dayanağı doğrulanamayan ifade'}</span>
      <span className="ers-issue-card-count">İşaret {issueNumber(issue)}{total > 1 ? ` / ${total}` : ''}</span>
      <button ref={closeRef} type="button" className="icon-btn ers-issue-card-close" aria-label="Açıklama kartını kapat" onClick={onClose}><Icons.Close size={14} aria-hidden="true" /></button>
    </div>
    <div className="rich-tip-body">
      <p className="ers-issue-card-reason">{issue.metin}</p>
      {issue.alinti && <figure className="ers-issue-card-quote">
        <figcaption>Modelin işaret ettiği özgün ifade</figcaption>
        <blockquote>{issue.alinti}</blockquote>
      </figure>}
      {kept ? <p className="ers-issue-card-decision"><Icons.Shield size={12} aria-hidden="true" /> Yönetici inceleme kararı{keptAt(issue)}. Bu karar ifadenin doğrulandığı anlamına gelmez; metin değişirse yeniden karar gerekir.</p>
        : <IssueCardGuide />}
      {(onEvidence || !readOnly) && <div className="ers-issue-card-actions">
        {onEvidence && claimIssueSection(issue) && <button type="button" className="btn sm ghost" onClick={() => onEvidence(issue)}>
          <Icons.Search size={12} aria-hidden="true" /> Bölüm kanıtları</button>}
        <IssueDecisionButton issue={issue} readOnly={readOnly} saved={saved} onKeep={onKeep} primary />
      </div>}
      <p className="ers-issue-card-foot">Bu işaret yalnızca Stüdyoda görünür; Word belgesine yazılmaz.</p>
    </div>
  </div>;
}

/**
 * İşaretli ifadelerin üzerine gelindiğinde ya da imleç ifadenin içine konduğunda açıklama kartını gösterir. Kart imleçle
 * üzerine gelinince açık kalır (etkileşimli), Esc ile kapanır ve kapatılan ifade için yeni etkileşime kadar açılmaz.
 * Klavye ile aynı bilgi ve kararlar bölüm başındaki işaret listesinden de verilebilir.
 */
export function ClaimIssueHover({ scopeRef, ownerRef, issues, total = issues.length, readOnly, saved, onKeep, onEvidence = null, controlRef = null, idPrefix = 'ers-issue-card' }) {
  const reducedMotion = useReducedMotion();
  const [state, setState] = useState(null);
  const [placement, setPlacement] = useState(null);
  const cardRef = useRef(null);
  const suspended = React.useContext(PopoversSuspended);
  const pendingShow = useRef(null);
  const hideTimer = useRef(0);
  const dismissed = useRef(null);
  const stateRef = useRef(null);
  stateRef.current = state;
  const byId = useMemo(() => new Map(issues.map((issue) => [issue.kimlik, issue])), [issues]);
  const issue = state ? byId.get(state.id) : null;

  const findAnchor = useCallback((id) => {
    if (!ISSUE_ID.test(id)) return null;
    return scopeRef.current?.querySelector(`[data-ers-sorun-hedef="${id}"], .ers-highlight-field[data-ers-sorun~="${id}"]`) ?? null;
  }, [scopeRef]);
  const cancelShow = useCallback(() => {
    clearTimeout(pendingShow.current?.timer);
    pendingShow.current = null;
  }, []);
  const show = useCallback((id, via, delay, trigger = document.activeElement, anchor = null) => {
    clearTimeout(hideTimer.current);
    if (pendingShow.current?.id === id && pendingShow.current.via === via && pendingShow.current.anchor === anchor) return;
    cancelShow();
    const open = () => {
      pendingShow.current = null;
      if (via !== 'liste' && document.activeElement?.closest('.ers-issue-card')) return;
      if (ownerRef) {
        if (ownerRef.current !== setState) ownerRef.current?.(null);
        ownerRef.current = setState;
      }
      setState({ id, via, trigger, anchor });
    };
    if (delay <= 0) open();
    else pendingShow.current = { id, via, anchor, timer: setTimeout(open, delay) };
  }, [cancelShow, ownerRef]);
  useEffect(() => () => {
    if (ownerRef?.current === setState) ownerRef.current = null;
  }, [ownerRef]);
  const hide = useCallback((delay = 0) => {
    cancelShow();
    clearTimeout(hideTimer.current);
    if (delay > 0) hideTimer.current = setTimeout(() => setState(null), delay);
    else setState(null);
  }, [cancelShow]);
  const dismiss = useCallback(() => {
    const current = stateRef.current;
    if (!current) { cancelShow(); return; }
    dismissed.current = { id: current.id, via: current.via };
    if (current.trigger?.isConnected && (cardRef.current?.contains(document.activeElement) || (current.via === 'liste' && document.activeElement === document.body))) {
      current.trigger.focus({ preventScroll: true });
    }
    hide();
  }, [cancelShow, hide]);

  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = {
      // Listeden “Metinde göster”: ifadeyi görünür kılar ve kartı açar.
      reveal(id, { trigger } = {}) {
        const anchor = findAnchor(id);
        if (!anchor) return false;
        dismissed.current = null;
        anchor.scrollIntoView?.({ block: 'center', behavior: reducedMotion ? 'instant' : 'smooth' });
        show(id, 'liste', 0, trigger, anchor);
        return true;
      }
    };
    return () => { controlRef.current = null; };
  }, [controlRef, findAnchor, reducedMotion, show]);

  useEffect(() => {
    const scope = scopeRef.current;
    if (suspended) { hide(); return undefined; }
    if (!scope) return undefined;
    const targetOf = (node) => {
      const element = node?.nodeType === 3 ? node.parentElement : node;
      const target = element?.closest?.(ISSUE_TARGET);
      if (!target || !scope.contains(target)) return null;
      return target;
    };
    const over = (event) => {
      const target = targetOf(event.target);
      if (!target || event.pointerType === 'touch' || cardRef.current?.contains(document.activeElement)) return;
      const id = target.dataset.ersSorunHedef;
      if (dismissed.current?.id === id && dismissed.current.via === 'imlec') return;
      if (stateRef.current?.anchor === target) { cancelShow(); clearTimeout(hideTimer.current); return; }
      show(id, 'imlec', 180, document.activeElement, target);
    };
    const out = (event) => {
      const target = targetOf(event.target);
      if (!target || event.pointerType === 'touch' || target.contains(event.relatedTarget) || cardRef.current?.contains(event.relatedTarget)
          || cardRef.current?.contains(document.activeElement)) return;
      if (dismissed.current?.id === target.dataset.ersSorunHedef) dismissed.current = null;
      if (pendingShow.current?.anchor === target) cancelShow();
      if (!stateRef.current || stateRef.current.via === 'imlec') hide(220);
    };
    const selection = () => {
      const current = document.getSelection?.();
      const target = current?.isCollapsed ? targetOf(current.anchorNode) : null;
      const id = target?.dataset.ersSorunHedef;
      if (pendingShow.current?.via === 'secim' && pendingShow.current.id !== id) cancelShow();
      if (target) {
        if (stateRef.current?.anchor === target) clearTimeout(hideTimer.current);
        if (dismissed.current?.id !== id) dismissed.current = null;
        if (dismissed.current?.id !== id && stateRef.current?.anchor !== target && !cardRef.current?.contains(document.activeElement)) show(id, 'secim', 320, document.activeElement, target);
        return;
      }
      if (scope.contains(current?.anchorNode ?? null)) dismissed.current = null;
      if (stateRef.current?.via === 'secim' && !cardRef.current?.contains(document.activeElement)) setState(null);
    };
    const key = (event) => {
      if (event.target?.closest?.('.page-help-card')) return;
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented || (!stateRef.current && !pendingShow.current)) return;
      event.preventDefault();
      dismiss();
    };
    const touch = (event) => {
      if (event.pointerType === 'touch' && !cardRef.current?.contains(event.target)) {
        dismissed.current = null;
        hide();
      }
    };
    scope.addEventListener('pointerover', over);
    scope.addEventListener('pointerout', out);
    document.addEventListener('selectionchange', selection);
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', touch);
    return () => {
      scope.removeEventListener('pointerover', over);
      scope.removeEventListener('pointerout', out);
      document.removeEventListener('selectionchange', selection);
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', touch);
    };
  }, [scopeRef, show, hide, cancelShow, dismiss, suspended]);

  useEffect(() => () => { cancelShow(); clearTimeout(hideTimer.current); }, [cancelShow]);

  const place = useCallback(() => {
    const current = stateRef.current;
    const previousAnchor = current?.anchor;
    const stillFlagged = previousAnchor?.isConnected && scopeRef.current?.contains(previousAnchor)
      && (previousAnchor.dataset.ersSorunHedef === current.id
        || (previousAnchor.classList.contains('ers-highlight-field') && previousAnchor.dataset.ersSorun?.split(' ').includes(current.id)));
    const anchor = stillFlagged ? previousAnchor : current ? findAnchor(current.id) : null;
    const card = cardRef.current;
    if (!current) return;
    if (!anchor) { setState(null); return; }
    if (!card) return;
    const zoom = appZoom();
    // Çok satırlı ifadede kart, metnin bütün satırlarının dışında kalır.
    const rect = anchor.getBoundingClientRect();
    const width = card.offsetWidth;
    const headerHeight = card.querySelector('.rich-tip-head').offsetHeight;
    const height = Math.max(card.offsetHeight, headerHeight + card.querySelector('.rich-tip-body').scrollHeight + 2);
    const viewportW = window.innerWidth / zoom;
    const viewportH = window.innerHeight / zoom;
    const anchorLeft = rect.left / zoom;
    const below = rect.bottom / zoom + 10;
    const aboveEdge = rect.top / zoom - 10;
    const roomBelow = viewportH - 8 - below;
    const roomAbove = aboveEdge - 8;
    const above = height > roomBelow && roomAbove > roomBelow;
    const maxHeight = Math.min(viewportH - 16, Math.max(headerHeight + 72, above ? roomAbove : roomBelow));
    const top = above ? aboveEdge - Math.min(height, maxHeight) : below;
    const left = Math.min(Math.max(8, anchorLeft - 16), Math.max(8, viewportW - width - 8));
    setPlacement({
      top: Math.max(8, Math.min(top, viewportH - Math.min(height, maxHeight) - 8)),
      maxHeight,
      left,
      above,
      arrow: Math.min(Math.max(14, anchorLeft + Math.min(rect.width / zoom / 2, 28) - left), width - 14)
    });
  }, [findAnchor, scopeRef]);

  useLayoutEffect(() => {
    if (!state) { setPlacement(null); return undefined; }
    place();
    let frame = 0;
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    // Canlı metin değişince (yazma, silme, süsleme yenilenmesi) aynı hedef denetimi yeniden çalışır.
    const observer = typeof MutationObserver === 'function' && scopeRef.current ? new MutationObserver(schedule) : null;
    observer?.observe(scopeRef.current, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-ers-sorun', 'data-ers-sorun-hedef'] });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [state, issues, place, scopeRef]);

  useLayoutEffect(() => {
    if (state?.via === 'liste' && placement && document.activeElement === state.trigger) {
      cardRef.current?.focus({ preventScroll: true });
    }
  }, [state, placement]);

  if (!issue || typeof document === 'undefined') return null;
  return ReactDOM.createPortal(<ClaimIssueCard issue={issue} total={total} readOnly={readOnly} saved={saved} cardId={`${idPrefix}-${issue.kimlik}`}
    onKeep={onKeep} onEvidence={onEvidence ? (item) => { hide(); onEvidence(item); } : null} onClose={dismiss} cardRef={cardRef}
    above={placement?.above} arrow={placement?.arrow}
    style={{ top: placement?.top ?? 0, left: placement?.left ?? 0, maxHeight: placement?.maxHeight, visibility: placement ? 'visible' : 'hidden' }}
    onKeyDown={(event) => {
      if (event.key !== 'Tab' || state?.via !== 'liste' || !state.trigger?.isConnected) return;
      const buttons = [...cardRef.current.querySelectorAll('button:not(:disabled)')];
      const active = document.activeElement;
      if (event.shiftKey ? active !== cardRef.current && active !== buttons[0] : active !== buttons.at(-1)) return;
      state.trigger.focus({ preventScroll: true });
      hide();
    }}
    onPointerEnter={() => { cancelShow(); clearTimeout(hideTimer.current); }}
    onPointerLeave={(event) => {
      if (state?.via === 'imlec' && !findAnchor(issue.kimlik)?.contains(event.relatedTarget)
          && !cardRef.current?.contains(document.activeElement)) hide(220);
    }} />, document.body);
}

const flagTarget = (flag) => ({
  'data-ers-sorun-hedef': flag.kimlik,
  'aria-description': flag.aciklama ?? flag.metin
});

/** Parçaların [from, to) aralığındaki kesiti (biçim korunur). */
function sliceRuns(runs, from, to) {
  const out = [];
  let cursor = 0;
  for (const run of runs) {
    const start = cursor;
    cursor += run.metin.length;
    if (cursor > from && start < to) out.push({ ...run, metin: run.metin.slice(Math.max(0, from - start), to - start) });
  }
  return out;
}

/** Çakışmayan alıntıları, özgün zengin metin biçimleriyle gösterir. */
function flaggedRuns(runs, ranges) {
  if (!ranges.length) return <Runs runs={runs} />;
  let cursor = 0;
  const parts = ranges.map(({ flag, from, to }) => {
    const before = cursor;
    cursor = to;
    return <React.Fragment key={from}>
      <Runs runs={sliceRuns(runs, before, from)} />
      <span className={`ers-claim-phrase is-${flag.durum}`} {...flagTarget(flag)}><Runs runs={sliceRuns(runs, from, to)} /></span>
    </React.Fragment>;
  });
  return <>{parts}<Runs runs={sliceRuns(runs, cursor, Infinity)} /></>;
}

export function ClaimTextBlock({ as: Tag = 'p', runs, flags = [], className = '', label = null }) {
  if (!flags.length) return <Tag className={className || undefined}>{label}<Runs runs={runs} /></Tag>;
  const { durum, whole, ranges } = claimFlagLayout(richTextBlockText({ parcalar: runs }), flags);
  const content = flaggedRuns(runs, ranges);
  const markerClass = `ers-claim-flag is-${durum}${whole && !label ? ' is-whole' : ''}`;
  return <Tag className={className ? `${className} ${markerClass}` : markerClass} data-ers-sorun={flags.map((flag) => flag.kimlik).join(' ')}
    {...(whole && !label ? flagTarget(whole) : {})}>
    {label}{whole && label ? <span className={`ers-claim-phrase is-${whole.durum}`} {...flagTarget(whole)}>{content}</span> : content}
  </Tag>;
}

/** Zengin metin bloklarının salt okunur gösterimi (inceleme, karşılaştırma, salt okunur taslak). */
export function RichBlocks({ blocks = [], className = '', flags = null, atBoundary }) {
  const out = [];
  let index = 0;
  const flagged = flags?.length
    ? claimFlagsByBlock(blocks.map((block) => richTextBlockText(block).normalize('NFC')), flags)
    : null;
  while (index < blocks.length) {
    if (atBoundary) out.push(atBoundary(index));
    const block = blocks[index];
    if (block.tur === 'madde' || block.tur === 'numara') {
      const items = [];
      const start = index;
      while (index < blocks.length && blocks[index].tur === block.tur) { items.push(blocks[index]); index += 1; }
      const Tag = block.tur === 'madde' ? 'ul' : 'ol';
      out.push(<Tag key={`l${start}`} className={`ers-list ${block.tur === 'madde' ? 'ers-list-bullet' : 'ers-list-ordered'}`}>
        {items.map((item, itemIndex) => <li key={itemIndex}><ClaimTextBlock runs={item.parcalar} flags={flagged?.get(start + itemIndex)} /></li>)}
      </Tag>);
      continue;
    }
    const heading = block.tur === 'alt_baslik';
    out.push(<ClaimTextBlock key={index} as={heading ? 'h5' : 'p'} className={heading ? 'ers-subheading' : undefined}
      runs={block.parcalar} flags={flagged?.get(index)} />);
    index += 1;
  }
  if (atBoundary) out.push(atBoundary(index));
  return <div className={`ers-prose ${className}`}>{out}</div>;
}

function Runs({ runs = [] }) {
  return runs.map((run, index) => {
    let node = run.metin;
    if (run.alti_cizili) node = <u>{node}</u>;
    if (run.italik) node = <em>{node}</em>;
    if (run.kalin) node = <strong>{node}</strong>;
    return <React.Fragment key={index}>{node}</React.Fragment>;
  });
}

/** Sözcük düzeyinde karşılaştırma: silinen ve eklenen metin hem renk hem çizgi/altı çizgiyle ayrılır. */
export function DiffView({ before, after, labelBefore = 'Önceki', labelAfter = 'Öneri' }) {
  const diff = wordDiff(before, after);
  return <div className="ers-diff">
    <div className="ers-diff-legend" aria-hidden="true">
      <span className="ers-diff-key is-removed">{labelBefore}</span>
      <span className="ers-diff-key is-added">{labelAfter}</span>
    </div>
    <p className="ers-diff-body">
      {diff.parcalar.map((part, index) => part.tur === 'ayni'
        ? <span key={index}>{part.metin}</span>
        : part.tur === 'silinen'
          ? <del key={index}><span className="ers-visually-hidden">[silinen: </span>{part.metin}<span className="ers-visually-hidden">]</span></del>
          : <ins key={index}><span className="ers-visually-hidden">[eklenen: </span>{part.metin}<span className="ers-visually-hidden">]</span></ins>)}
    </p>
    {diff.kesildi && <p className="ers-hint">Metin uzun olduğu için karşılaştırma bütün metin değişimi olarak gösteriliyor.</p>}
  </div>;
}

/** Korumalı blok çerçevesi: kullanıcıya bu içeriğin neden düzenlenemediğini söyler. */
export function ProtectedFrame({ title, reason = 'Sunucunun yetkili kayıtlardan hesapladığı içerik; metin düzenleyiciyle değiştirilemez.', children }) {
  return <figure className="ers-protected">
    <figcaption className="ers-protected-head">
      <span>{title}</span>
      <span className="ers-protected-lock" title={reason}><Icons.Shield size={12} aria-hidden="true" /> Korumalı</span>
    </figcaption>
    {children}
    <p className="ers-visually-hidden">{reason}</p>
  </figure>;
}

export function KpiCards({ cards = [] }) {
  if (!cards.length) return null;
  return <ProtectedFrame title="Gösterge kartları">
    <div className={`ers-kpis${cards.length <= 2 ? ' is-sparse' : ''}`} data-ers-kart-sayisi={cards.length}>
      {cards.map((card) => <div key={card.name} className={`ers-kpi${card.dikkat ? ' is-attention' : ''}`}>
        <span className="ers-kpi-value">{card.degerMetni}</span>
        <span className="ers-kpi-label">{card.etiket}</span>
        {card.pay != null && <span className="ers-kpi-track" aria-hidden="true"><span style={{ width: `${card.pay}%` }} /></span>}
        <span className="ers-kpi-desc">{card.aciklama}</span>
      </div>)}
    </div>
  </ProtectedFrame>;
}

export function OpenTaskChart({ chart, number = 1 }) {
  if (!chart) return null;
  const max = Math.max(1, ...chart.noktalar.map((point) => point.deger));
  return <ProtectedFrame title={`Şekil ${number}`}>
    <div className="ers-chart" role="img" aria-label={`${chart.baslik}: ${chart.noktalar.map((point) => `${point.etiket} ${point.deger}`).join(', ')}`}>
      {chart.noktalar.map((point) => <div key={point.etiket} className="ers-chart-row">
        <span className="ers-chart-label">{point.etiket}</span>
        <span className="ers-chart-track"><span className="ers-chart-bar" style={{ width: `${(point.deger / max) * 100}%`, background: `#${point.renk}` }} /></span>
        <span className="ers-chart-value">{point.deger}</span>
      </div>)}
    </div>
    <p className="ers-caption">Şekil {number}: {chart.baslik}</p>
  </ProtectedFrame>;
}

export function ProjectTable({ table, number = 1 }) {
  if (!table) return null;
  if (table.gruplar) return <ComparisonTable table={table} number={number} />;
  return <ProtectedFrame title={`Tablo ${number}`}>
    <p className="ers-caption">Tablo {number}: {table.baslik}</p>
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={`Tablo ${number}`}>
      <table className="ers-table" aria-label={`Tablo ${number}: ${table.baslik}`}>
        <thead><tr><th scope="col">Proje</th><th scope="col" className="is-measure">Dönemde Tamamlanan</th><th scope="col" className="is-measure">Veri Kapsamı</th></tr></thead>
        <tbody>
          {table.satirlar.map((row, index) => <tr key={index}><th scope="row">{row.proje}</th><td className="is-measure">{row.degerMetni}</td><td className="is-measure">{row.kapsam}</td></tr>)}
        </tbody>
        <tfoot><tr><th scope="row">Kapsam Toplamı</th><td className="is-measure">{table.toplam?.degerMetni ?? '—'}</td><td className="is-measure">{table.toplam?.kapsam ?? '—'}</td></tr></tfoot>
      </table>
    </div>
    {table.notlar.length > 0 && <p className="ers-caption">{table.notlar.join(' ')}</p>}
  </ProtectedFrame>;
}

/** Seçilen boyutların karşılaştırması (Word'deki Tablo 1 ile aynı satırlar); gecikme payı kapsamın üstündeki satır vurgulanır. */
function ComparisonTable({ table, number }) {
  const caption = `Tablo ${number}: ${table.baslik}`;
  const row = ({ ad, hucreler, dikkat }, key) => <tr key={key}><th scope="row">{ad}</th>
    {hucreler.map((cell, index) => <td key={index} className={`is-measure${dikkat && index === 1 ? ' is-late' : ''}`}>{cell}</td>)}</tr>;
  return <ProtectedFrame title={`Tablo ${number}`}>
    <p className="ers-caption">{caption}</p>
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={`Tablo ${number}`}>
      <table className="ers-table ers-table-compare" aria-label={caption}>
        <thead><tr>{table.sutunlar.map((title, index) => <th key={title} scope="col" className={index ? 'is-measure' : undefined}>{title}</th>)}</tr></thead>
        {table.gruplar.map((group, order) => <tbody key={order}>
          {group.baslik && <tr className="ers-table-group"><th scope="rowgroup" colSpan={table.sutunlar.length}>{group.baslik}</th></tr>}
          {group.satirlar.map(row)}
        </tbody>)}
        <tfoot>{row(table.toplam)}</tfoot>
      </table>
    </div>
    {table.notlar.length > 0 && <p className="ers-caption">{table.notlar.join(' ')}</p>}
  </ProtectedFrame>;
}

export function SourceNote({ text }) {
  if (!text) return null;
  return <ProtectedFrame title="Kaynak ve Yöntem Notu" reason="Kaldırılamaz bütünlük açıklaması: kanıt sınırlarını ve yapay zekâ desteğini bildirir.">
    <p className="ers-source-note"><strong>Kaynak ve Yöntem Notu:</strong> {text}</p>
  </ProtectedFrame>;
}

/** Ek görev tablosundaki durum simgeleri; Word tablosundaki simgelerle aynı durumu ayırır. */
const APPENDIX_STATUS_ICONS = Object.freeze({
  tamamlandi: 'done', devam_ediyor: 'in_progress', baslamadi: 'todo', beklemede: 'cancelled', engelli: 'rejected', acik: 'todo'
});

export function AppendixTable({ appendix }) {
  if (!appendix) return null;
  const groups = Array.isArray(appendix.gruplar) ? appendix.gruplar : null;
  const flatRows = Array.isArray(appendix.satirlar) ? appendix.satirlar : [];
  const columns = Array.isArray(appendix.sutunlar) ? appendix.sutunlar : [];
  const intro = [...new Set([appendix.giris, appendix.aciklama].filter(Boolean))].join(' ');
  // Gecikme ve tarih sütunları Word tablosundaki gibi sağa yaslanır.
  const cellClass = (index, late = false) => (index < 2 ? undefined : late && index === 2 ? 'is-measure is-late' : 'is-measure');
  return <ProtectedFrame title="Ekler">
    <h4 className="ers-appendix-title">{appendix.baslik}</h4>
    {intro && <p className="ers-appendix-intro">{intro}</p>}
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={appendix.baslik}>
      <table className="ers-table ers-table-dense" aria-label={appendix.baslik}>
        <thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={groups ? cellClass(index) : undefined}>{column}</th>)}</tr></thead>
        {groups ? groups.map((group) => <tbody key={group.proje}>
          <tr className="ers-table-group"><th scope="rowgroup" colSpan={columns.length}>{group.proje}<span> · {group.sayi} görev</span></th></tr>
          {group.satirlar.map((row, rowIndex) => <tr key={rowIndex}>{row.hucreler.map((cell, index) => index === 0
            ? <th key={index} scope="row">{cell}</th> : <td key={index} className={cellClass(index, row.gecikmis)}>
              {index === 1 && APPENDIX_STATUS_ICONS[row.durum]
                ? <span className="ers-table-status"><StatusIcon id={APPENDIX_STATUS_ICONS[row.durum]} size={12} />{cell}</span> : cell}
            </td>)}</tr>)}
        </tbody>) : <tbody>
          {flatRows.map((row, rowIndex) => {
            const cells = Array.isArray(row) ? row : (row?.hucreler ?? []);
            return <tr key={rowIndex}>{cells.map((cell, index) => index === 0
              ? <th key={index} scope="row">{cell}</th> : <td key={index}>{cell}</td>)}</tr>;
          })}
        </tbody>}
      </table>
    </div>
  </ProtectedFrame>;
}

const TYPE_LABELS = Object.freeze({ olcu: 'Ölçü', gorev: 'Görev', not: 'Görev notu', hareket: 'Hareket özeti', turetilmis: 'Sunucu türetimi', kaynak: 'Yönetici kaynağı' });
const SOURCE_FILE_LABELS = Object.freeze({ docx: 'Word', pdf: 'PDF', xlsx: 'Excel' });
const CLAIM_LABELS = Object.freeze({
  nesnel_olgu: 'Olgu', desteklenen_yorum: 'Yorum', desteksiz_maddi_iddia: 'Desteksiz maddi iddia', editoryal_dil: 'Dil'
});

export function ClaimSummary({ claim }) {
  return <>
    <span className={`ers-claim-class is-${claim.sinif}`}>{CLAIM_LABELS[claim.sinif] ?? claim.sinif}</span>
    <span className="ers-claim-quote">“{claim.alinti}”{!claim.bulundu && ' · Birebir eşleşme yok'}</span>
    <span className="ers-claim-refs">{claim.kanitlar.join(', ')}</span>
  </>;
}

export function ReviewDisclosure({ item }) {
  return <>{item.yonerge ?? item.etiket}{item.kanitlar.length > 0 && ` (${item.kanitlar.join(', ')})`}</>;
}

/** Yetkili kanıt öğesinin inceleme gösterimi; not metni kayıtlı kullanıcı metni olarak işaretlenir. */
export function EvidenceItem({ item, evidenceById }) {
  return <div className={`ers-ev ers-ev-${item.tur}`}>
    <span className="ers-ev-type"><span className="ers-ev-id">{item.kimlik}</span>{TYPE_LABELS[item.tur] ?? item.tur}</span>
    {item.tur === 'olcu' && <span className="ers-ev-main">{item.etiket}: <strong>{item.deger ?? 'bilinmiyor'}</strong> <span className="ers-ev-meta">{[item.kapsam, item.zaman, item.kismi ? 'kısmi' : null].filter(Boolean).join(' · ')}</span></span>}
    {item.tur === 'gorev' && <>
      <span className="ers-ev-main">{item.baslik}</span>
      <span className="ers-ev-meta">{[item.proje, item.durum, item.oncelik, item.hedefBitis ? `hedef ${item.hedefBitis}` : null,
        item.gerceklesenBitis ? `gerçekleşen ${item.gerceklesenBitis}` : null,
        item.tamamlandigiProje ? `tamamlandığı proje ${item.tamamlandigiProje}` : null,
        item.gecikmeGun ? `${item.gecikmeGun} gün gecikme` : null].filter(Boolean).join(' · ')}</span>
      {Object.entries({ oncul: 'Öncül', ardil: 'Ardıl' }).map(([key, label]) => item.bagimliliklar?.[key]?.length > 0 &&
        <span key={key} className="ers-ev-meta">{label}: {item.bagimliliklar[key].map((id) => {
          const related = evidenceById?.get(id);
          return related?.tur === 'gorev' ? `${id} · ${related.baslik}` : id;
        }).join(', ')}
          {item.bagimliliklar[`${key}_gosterilmeyen_sayi`] ? ` (+${item.bagimliliklar[`${key}_gosterilmeyen_sayi`]} gösterilmeyen)` : ''}</span>)}
      {item.isaretler.length > 0 && <span className="ers-ev-tags">{item.isaretler.map((tag) => <span key={tag}>{tag}</span>)}</span>}
    </>}
    {item.tur === 'not' && <>
      <span className="ers-ev-meta">{[item.gorev ?? 'Görev', item.gorevKaniti, item.proje,
        item.kayitZamani ? `kayıt ${item.kayitZamani}` : 'kayıt zamanı bilinmiyor',
        item.surum === 'tarihsel' ? 'tarihsel not' : null,
        item.surumSira != null ? `sürüm ${item.surumSira}/${item.toplamSurum}` : null,
        item.sonrakiDegisiklik ? `sonraki değişiklik ${item.sonrakiDegisiklik}` : null,
        item.kirpildi ? 'kırpıldı' : null].filter(Boolean).join(' · ')}</span>
      <blockquote className="ers-ev-note" lang="tr">{item.metin}</blockquote>
      <span className="ers-ev-meta">Kayıtlı kullanıcı metni; doğrulanmış olgu değildir.{item.yonergeIceriyor ? ' İçindeki yönergeler izlenmedi.' : ''}</span>
    </>}
    {item.tur === 'hareket' && <span className="ers-ev-main">{item.ozet} <span className="ers-ev-meta">{item.zaman}{item.kismi ? ' · kısmi kayıt' : ''}</span></span>}
    {item.tur === 'turetilmis' && <span className="ers-ev-main">{item.etiket}{item.ozet ? `: ${item.ozet}` : ''} <span className="ers-ev-meta">{item.kosul}</span></span>}
    {item.tur === 'kaynak' && <>
      <span className="ers-ev-badge">Yönetici kaynağı · doğrulanmış Rota kaydı değildir</span>
      <span className="ers-ev-meta ers-ev-source-meta">{[item.kaynakAdi, /^Y[1-9]\d*$/u.test(item.kaynak) ? `Belge ${item.kaynak.slice(1)}` : null, SOURCE_FILE_LABELS[item.dosyaTuru], item.konum].filter(Boolean).join(' · ')}</span>
      <blockquote className="ers-ev-note ers-ev-source" lang="tr" tabIndex={0} aria-label={`Kaynak alıntısı ${item.kimlik}`}>{item.metin}</blockquote>
    </>}
  </div>;
}
