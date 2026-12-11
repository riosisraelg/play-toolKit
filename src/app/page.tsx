'use client';

import React, { useEffect, useState } from 'react';
import GlobalModal from '../components/GlobalModal';
import AppleMusicLyrics, { ActivePane } from '../components/AppleMusicLyrics';
import ApuntadorView from '../components/ApuntadorView';
import { usePwa } from '../components/PwaProvider';
import { YOUTUBE_URL } from '../data/songData';
import { EPUB_FILENAME, EPUB_PUBLIC_PATH, triggerEpubDownload } from '../utils/epubGenerator';
import { DEFAULT_ROLE_ID } from '../utils/guionRoles';
import { PLAY } from '../data/playConfig';
import { loadRehearsalState, saveRehearsalStateDebounced } from '../utils/offlineStore';

export default function HomePage() {
  // The app opens on the main menu; a PWA shortcut (?pane=) still opens the player directly
  const [modalOpen, setModalOpen] = useState(false);
  const [explicitPane, setExplicitPane] = useState<ActivePane | undefined>(undefined);
  const [autoPlayCancionSeq, setAutoPlayCancionSeq] = useState(0);
  const [selectedRole, setSelectedRole] = useState<string>(DEFAULT_ROLE_ID);
  // Apuntador (prompter) mode: `/?modo=apuntador` or the button on the home screen
  const [apuntador, setApuntador] = useState(false);

  const { isOnline, installHintPlatform, triggerInstallPrompt } = usePwa();

  // Support PWA app shortcuts (`/?pane=cancion` or `/?pane=guion`) & restore selectedRole
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('modo') === 'apuntador') {
      setApuntador(true);
      setModalOpen(false);
    }
    const paneParam = params.get('pane');
    if (paneParam === 'cancion' || paneParam === 'guion') {
      setExplicitPane(paneParam);
      if (params.get('modo') !== 'apuntador') setModalOpen(true);
    }
    void loadRehearsalState().then((saved) => {
      if (saved.selectedRole) {
        setSelectedRole(saved.selectedRole);
      }
    });
  }, []);

  const openWithPane = (pane: ActivePane) => {
    setExplicitPane(pane);
    if (pane === 'cancion') {
      setAutoPlayCancionSeq((s) => s + 1);
    }
    saveRehearsalStateDebounced({ activePane: pane });
    setModalOpen(true);
  };

  const setApuntadorMode = (on: boolean) => {
    setApuntador(on);
    if (on) setModalOpen(false);
    const url = new URL(window.location.href);
    if (on) url.searchParams.set('modo', 'apuntador');
    else url.searchParams.delete('modo');
    window.history.replaceState(null, '', url.toString());
  };

  if (apuntador) {
    return <ApuntadorView onExit={() => setApuntadorMode(false)} />;
  }

  // Main menu: background + square buttons with plain text only
  const menuItems: { label: string; onClick?: () => void; href?: string; download?: string }[] = [
    { label: 'Canción', onClick: () => openWithPane('cancion') },
    { label: 'Guion', onClick: () => openWithPane('guion') },
    { label: 'Apuntador', onClick: () => setApuntadorMode(true) },
    { label: 'Libro EPUB', href: EPUB_PUBLIC_PATH, download: EPUB_FILENAME },
  ];
  if (YOUTUBE_URL && isOnline) {
    menuItems.push({ label: 'YouTube', href: YOUTUBE_URL });
  }
  if (installHintPlatform === 'prompt') {
    menuItems.push({ label: 'Instalar', onClick: () => void triggerInstallPrompt() });
  }

  return (
    <main className="home-menu-shell">
      <nav className="home-menu-grid" aria-label={`Menú · ${PLAY.title}`}>
        {menuItems.map((item) =>
          item.href ? (
            <a
              key={item.label}
              className="home-menu-btn"
              href={item.href}
              download={item.download}
              target={item.download ? undefined : '_blank'}
              rel={item.download ? undefined : 'noopener noreferrer'}
              onClick={item.download ? (e) => triggerEpubDownload(e, selectedRole) : undefined}
            >
              {item.label}
            </a>
          ) : (
            <button key={item.label} type="button" className="home-menu-btn" onClick={item.onClick}>
              {item.label}
            </button>
          )
        )}
      </nav>

      <GlobalModal
        isOpen={modalOpen}
        isClosing={false}
        onClose={() => setModalOpen(false)}
        className="apple-music-mode"
        hideCloseBtn={true}
      >
        <AppleMusicLyrics
          initialPane={explicitPane}
          autoPlayCancionSeq={autoPlayCancionSeq}
          onClose={() => setModalOpen(false)}
          onSelectedRoleChange={setSelectedRole}
        />
      </GlobalModal>
    </main>
  );
}
