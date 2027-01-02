'use client';
import { useEffect, useId, useState } from 'react';
import { ActionMenu } from '../AnchoredPopover.jsx';
import { Icons } from '../icons';
import { Avatar } from '../ui';
import { resolveUserDepartmentLabel, resolveUserDisplayName } from '../../domain/identity/sessionUser.js';
import { useCurrentUser, useDataLifecycle } from '../../state/hooks';
import { dataRefreshTime } from './dataRefreshLabel.js';

/**
 * Kenar çubuğu kullanıcı bloğu ve hesap menüsü.
 *
 * Kimlik SUNUCUDAN gelir: Gerçek Sistem'de doğrulanmış Keycloak oturumundan
 * üretilen `session.currentUser`. Buradaki hiçbir değer yetkilendirmede
 * kullanılmaz; yalnızca gösterim amaçlıdır. Ad altındaki satır Keycloak
 * `department` claim'idir; değer yoksa nötr bir yedek metin gösterilir.
 *
 * Seyrek açılan sayfalar (Ayarlar, Kullanım Rehberi, yetkilide Sistem Yönetimi),
 * tam ekran, tema ve oturum kapatma adın arkasındaki menüdedir; aynı sayfalar arama ve
 * komut paletinde de bulunur. Menünün altında, verilerin sunucudan en son ne
 * zaman geldiği okunur; veriler kendiliğinden yenilenir.
 *
 * @param {{id: string, label: string, icon: string}[]} props.pages oturumun açabildiği hesap sayfaları
 * @param {string | null} props.activePage açık sayfanın kimliği; hesap sayfasıysa avatar ve menü öğesi seçili görünür
 * @param {(open: boolean) => void} props.onMenuChange menü açıkken kenar çubuğu daralmaz
 */
export function SidebarUserPanel({
  theme,
  onToggleTheme,
  pages = [],
  activePage = null,
  onNavigate,
  onMenuChange,
  sidebarPinned,
  showSidebarPin = true,
  onToggleSidebarPin,
  signOutState,
  screen
}) {
  const currentUser = useCurrentUser();
  const timeId = useId();
  const { lastRefreshedAt } = useDataLifecycle();
  const [dayCheck, updateDay] = useState(0);
  useEffect(() => {
    const now = new Date();
    if (!lastRefreshedAt || new Date(lastRefreshedAt).toDateString() !== now.toDateString()) return undefined;
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => updateDay(day => day + 1), midnight - now);
    return () => clearTimeout(timer);
  }, [lastRefreshedAt, dayCheck]);
  const refreshedAt = dataRefreshTime(lastRefreshedAt);
  const [anchor, setAnchor] = useState(null);
  const { canSignOut, signOut, signingOut, signOutError } = signOutState;

  const name = resolveUserDisplayName(currentUser);
  const department = resolveUserDepartmentLabel(currentUser);
  const employeeNo = currentUser?.employeeNo || currentUser?.sicil || null;

  const light = theme === 'light';

  useEffect(() => () => onMenuChange?.(false), [onMenuChange]);
  const showMenu = (element) => {
    setAnchor(element);
    onMenuChange?.(Boolean(element));
  };
  const items = [
    ...pages.map((page) => ({ label: page.label, icon: Icons[page.icon], current: page.id === activePage, onSelect: () => onNavigate(page.id) })),
    ...(pages.length ? [null] : []),
    ...(screen ? [{ id: 'fullscreen', label: screen.focused ? 'Görünümden çık' : screen.active ? 'Tam ekrandan çık' : 'Tam ekran', icon: screen.active ? Icons.Minimize : Icons.Maximize, tone: 'blue', onSelect: () => (screen.active ? screen.exit() : screen.enter()) }] : []),
    { label: light ? 'Koyu temaya geç' : 'Açık temaya geç', icon: light ? Icons.Moon : Icons.Sun, tone: 'violet', onSelect: onToggleTheme },
    ...(canSignOut ? [{ label: 'Oturumu kapat', icon: Icons.LogOut, tone: 'amber', disabled: signingOut ? 'Oturum kapatılıyor…' : undefined, onSelect: signOut }] : [])
  ];

  // Daraltılmış rayda yalnızca avatar ve sabitleme düğmesi görünür; ad ve
  // departman ray genişleyince aynı yerde belirir.
  return (
    <div className="sidebar-user-panel">
      <div className="sidebar-user-row">
        <button
          type="button"
          data-tour="kenar.hesap"
          className={`user-chip${pages.some((page) => page.id === activePage) ? ' is-current' : ''}`}
          aria-label={`${name} ${department}, hesap menüsü`}
          aria-describedby={refreshedAt ? timeId : undefined}
          aria-haspopup="menu"
          aria-expanded={Boolean(anchor)}
          onClick={(event) => showMenu(anchor ? null : event.currentTarget)}
        >
          <Avatar name={name} employeeNo={employeeNo} size="lg" />
          <span className="col user-chip-copy" style={{ gap: 1, flex: 1, minWidth: 0 }}>
            <span className="name" title={name}>{name}</span>
            <span className="department" title={department}>{department}</span>
          </span>
          <Icons.ChevronDown size={14} className="user-chip-caret" />
        </button>
        {refreshedAt && <span className="sr-only" id={timeId}>Son güncelleme {refreshedAt}</span>}
        {showSidebarPin && <SidebarPinButton pinned={sidebarPinned} onToggle={onToggleSidebarPin} />}
      </div>
      {signOutError && (
        <span role="alert" className="sidebar-signout-error">{signOutError}</span>
      )}
      {anchor && <ActionMenu anchor={anchor} label="Hesap menüsü" dismissOnTab items={items}
        note={<>{refreshedAt && <>Son güncelleme {refreshedAt}<br /></>}MERGEN Rota · Sürüm 1.0</>} onClose={() => showMenu(null)} />}
    </div>
  );
}

function SidebarPinButton({ pinned, onToggle }) {
  const label = pinned ? 'Kenar çubuğu sabitlemesini kaldır' : 'Kenar çubuğunu açık sabitle';
  const Icon = pinned ? Icons.Pin : Icons.PinOff;
  return (
    <button type="button" className={`sidebar-pin-button${pinned ? ' active' : ''}`} onClick={onToggle} aria-pressed={pinned} title={label} aria-label={label}>
      <Icon size={15} />
    </button>
  );
}
