// ==UserScript==
// @name         KinoPub Download button
// @namespace    http://tampermonkey/
// @version      0.1012
// @description  Injects a dropdown button to download the current episode/movie from KinoPub website
// @author       MrModest
// @match        https://*.kinopub.ru/item/view/*
// @match        https://kino.pub/item/view/*
// @match        https://*.qil.ovh/item/view/*
// @match        https://*.kkj.ovh/item/view/*
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

/*
 * How it works, in the order of the sections below:
 *
 *   Page       reads the URL and finds the place for the buttons (the only part that knows the site's markup)
 *   API        loads the raw item from the KinoPub API
 *   Media      converts the raw item to the few fields the script needs
 *   Menus      decides which menus to show, as plain data
 *   Rendering  turns that data into elements
 *   Main       connects everything
 *
 * The types are described in models.d.ts.
 */
(function () {
  'use strict';

  /**
   * @typedef { import('./models').Item } Item
   * @typedef { import('./models').ItemResponse } ItemResponse
   * @typedef { import('./models').PageLocation } PageLocation
   * @typedef { import('./models').Media } Media
   * @typedef { import('./models').MediaEpisode } MediaEpisode
   * @typedef { import('./models').DownloadFile } DownloadFile
   * @typedef { import('./models').Menu } Menu
   * @typedef { import('./models').MenuItem } MenuItem
   */

  const API_URL = 'https://api.service-kp.com/v1';
  const TOKEN_KEY = 'access_token'; // key in the userscript manager's storage, not the token itself
  const BULK_QUALITY = '1080p'; // an episode without it is downloaded in the first listed quality

  /* ---------- Page ---------- */

  /** @returns {PageLocation} */
  function readLocation() {
    // '/item/view/12939/s1e2', a movie can have no episode part or 's0e1'
    const [, mediaId, season, episode] = location.pathname.match(/\/item\/view\/(\d+)(?:\/s(\d+)e(\d+))?/);
    return { mediaId, season: Number(season ?? 0), episode: Number(episode ?? 1) };
  }

  /** @param {() => void} callback */
  function onLocationChange(callback) {
    // The new player switches episodes via history.replaceState, without reloading the page
    window.navigation?.addEventListener('currententrychange', callback);
  }

  function addContainer() {
    const parent = document.querySelector('.kp-stack') // new UI
      ?? document.querySelector('button[data-target="#report"]')?.parentElement // old UI
      ?? document.querySelector('#movie-status')?.parentElement; // old UI
    if (!parent) throw new Error("Can't find a place for the download buttons");

    const container = document.createElement('div');
    container.id = 'kp-downloader';
    container.style.display = 'contents'; // keep the page's own button layout
    parent.append(container);
    return container;
  }

  /* ---------- API ---------- */

  class TokenError extends Error {}

  /**
   * @param {string} mediaId
   * @returns {Promise<Item>}
   * @throws {TokenError} if the access token is missing or rejected
   */
  async function fetchItem(mediaId) {
    const token = GM_getValue(TOKEN_KEY, '');
    if (!token) throw new TokenError('No access token');

    const response = await fetch(`${API_URL}/items/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status === 401) throw new TokenError('The access token is rejected');
    if (!response.ok) throw new Error(`The API responded with status ${response.status}`);

    /** @type {ItemResponse} */
    const body = await response.json();
    if (body.status !== 200) throw new Error(`The API responded with status ${body.status}`);
    return body.item;
  }

  function askForToken() {
    const token = prompt('KinoPub API access token (see README)')?.trim();
    if (!token) return;

    GM_setValue(TOKEN_KEY, token);
    location.reload();
  }

  /* ---------- Media ---------- */

  /**
   * @param {Item} item
   * @returns {Media}
   */
  function toMedia(item) {
    const isSeries = !!item.seasons;
    const rawEpisodes = item.seasons?.flatMap(s => s.episodes) ?? item.videos ?? [];

    const episodes = rawEpisodes
      .filter(e => e.files?.length > 0)
      .map(e => {
        const name = isSeries ? `s${e.snumber}e${e.number}` : toSafeFilename(item.title);
        return {
          season: e.snumber,
          number: e.number,
          videos: e.files.map(f => ({
            label: f.quality,
            url: f.url.http,
            filename: `${name}.${getExtension(f.file)}`
          })),
          subtitles: uniqueByLabel((e.subtitles ?? []).map(s => ({
            label: s.lang,
            url: s.url,
            filename: `${name}-${s.lang}.${getExtension(s.file)}`
          })))
        };
      });

    return { isSeries, episodes };
  }

  /**
   * The episode from the URL, or the first one if the URL doesn't name any
   * @param {Media} media
   * @param {PageLocation} location
   * @returns {MediaEpisode | undefined}
   */
  function findEpisode({ episodes }, { season, episode }) {
    const exact = episodes.find(e => e.season === season && e.number === episode);
    return exact ?? (season === 0 ? episodes[0] : undefined);
  }

  /**
   * @param {DownloadFile[]} files
   * @param {string} label
   */
  function findByLabel(files, label) {
    return files.find(f => f.label === label);
  }

  /** @param {DownloadFile[]} files */
  function uniqueByLabel(files) {
    return files.filter(f => findByLabel(files, f.label) === f);
  }

  /** @param {string} path */
  function getExtension(path) {
    return path.split('.').pop();
  }

  /** @param {string} name */
  function toSafeFilename(name) {
    return name.replace(/[<>:"/\\|?*]/g, '_');
  }

  /* ---------- Menus ---------- */

  /**
   * To add a menu, add it to this list. Menus without items are not shown.
   * @param {Media} media
   * @param {PageLocation} location
   * @returns {Menu[]}
   */
  function buildMenus(media, location) {
    const episode = findEpisode(media, location);
    const season = episode?.season ?? location.season;
    const videos = episode?.videos ?? [];
    const subtitles = episode?.subtitles ?? [];

    /** @type {Menu[]} */
    const menus = [
      { label: `Download (${media.isSeries ? videos[0]?.filename : 'Movie'})`, items: videos },
      { label: 'Download (Subtitles)', items: subtitles }
    ];
    if (media.isSeries) {
      menus.push(
        { label: 'Download (.crawlJob)', items: buildVideoCrawljobs(media, season) },
        { label: 'Subtitles (.crawlJob)', items: subtitles.flatMap(s => buildSubtitleCrawljobs(media, season, s.label)) }
      );
    }
    return menus.filter(m => m.items.length > 0);
  }

  /**
   * @param {Media} media
   * @param {number} season
   * @returns {MenuItem[]}
   */
  function buildVideoCrawljobs(media, season) {
    return buildCrawljobs(media, season, '', episode => ({
      url: (findByLabel(episode.videos, BULK_QUALITY) ?? episode.videos[0]).url,
      filename: `e${episode.number}.mp4`
    }));
  }

  /**
   * @param {Media} media
   * @param {number} season
   * @param {string} language
   * @returns {MenuItem[]}
   */
  function buildSubtitleCrawljobs(media, season, language) {
    return [
      { header: language },
      ...buildCrawljobs(media, season, `-${language}`, episode => findByLabel(episode.subtitles, language))
    ];
  }

  /**
   * Menu items for bulk download via JDownloader2: one for the season and one for the whole series
   * @param {Media} media
   * @param {number} season
   * @param {string} suffix end of the `.crawljob` file name
   * @param {(episode: MediaEpisode) => { url: string, filename: string } | undefined} pickFile episodes without a file are skipped
   * @returns {MenuItem[]}
   */
  function buildCrawljobs({ episodes }, season, suffix, pickFile) {
    if (episodes.length === 0) return [];
    const seasonEpisodes = episodes.filter(e => e.season === season);

    return [
      {
        label: `Whole season (${season})`,
        filename: `JDownloader2-${season}${suffix}.crawljob`,
        getContent: () => toCrawljob(seasonEpisodes, pickFile)
      },
      {
        label: 'Whole TV Series',
        filename: `JDownloader2${suffix}.crawljob`,
        getContent: () => toCrawljob(episodes, pickFile)
      }
    ];
  }

  /**
   * @param {MediaEpisode[]} episodes
   * @param {(episode: MediaEpisode) => { url: string, filename: string } | undefined} pickFile
   * @returns {string} content of a `.crawljob` file
   */
  function toCrawljob(episodes, pickFile) {
    const jobs = episodes.flatMap(episode => {
      const file = pickFile(episode);
      if (!file) return [];
      return [{
        text: file.url,
        filename: file.filename,
        packageName: `s${episode.season}`,
        autoStart: 'TRUE',
        autoConfirm: 'TRUE'
      }];
    });
    return JSON.stringify(jobs);
  }

  /* ---------- Rendering ---------- */

  /**
   * @template {keyof HTMLElementTagNameMap} T
   * @param {T} tag
   * @param {string} className
   * @param {string} text
   */
  function createElement(tag, className, text = '') {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  /**
   * @param {string} text
   * @param {() => void} [onClick] the button is disabled without it
   * @param {string} [className]
   */
  function createButton(text, onClick, className = 'btn btn-secondary') {
    const button = createElement('button', className, text);
    button.type = 'button';
    if (onClick) button.addEventListener('click', onClick);
    else button.disabled = true;
    return button;
  }

  /**
   * @param {string} text
   * @param {string} url
   * @param {string} filename
   */
  function createDownloadLink(text, url, filename) {
    const link = createElement('a', 'dropdown-item', text);
    link.href = url;
    link.download = filename;
    return link;
  }

  /** @param {Menu} menu */
  function renderMenu({ label, items }) {
    const toggle = createElement('button', 'btn btn-secondary dropdown-toggle', label);
    toggle.type = 'button';
    toggle.dataset.bsToggle = 'dropdown'; // new UI (Bootstrap 5)
    toggle.dataset.toggle = 'dropdown'; // old UI (Bootstrap 4)
    toggle.ariaHasPopup = 'true';
    toggle.ariaExpanded = 'false';

    const list = createElement('div', 'dropdown-menu');
    list.style.maxHeight = '50vh';
    list.style.overflowY = 'auto';
    list.append(...items.map(renderMenuItem));

    const dropdown = createElement('div', 'dropdown');
    dropdown.append(toggle, list);
    return dropdown;
  }

  /** @param {MenuItem} item */
  function renderMenuItem(item) {
    if ('header' in item) {
      return createElement('h6', 'dropdown-header', item.header);
    }
    if ('getContent' in item) {
      return createButton(item.label, () => saveFile(item.filename, item.getContent()), 'dropdown-item');
    }
    const link = createDownloadLink(item.label, item.url, item.filename);
    link.style.fontFamily = 'monospace, monospace';
    return link;
  }

  /**
   * @param {string} filename
   * @param {string} json
   */
  function saveFile(filename, json) {
    createDownloadLink('', `data:text/json;charset=utf-8,${encodeURIComponent(json)}`, filename).click();
  }

  /* ---------- Main ---------- */

  async function main() {
    const container = addContainer();

    async function load() {
      container.replaceChildren();
      try {
        const media = toMedia(await fetchItem(readLocation().mediaId));
        const showMenus = () => {
          const menus = buildMenus(media, readLocation()).map(renderMenu);
          container.replaceChildren(...(menus.length > 0 ? menus : [createButton('No downloads available')]));
        };
        showMenus();
        onLocationChange(showMenus);
      } catch (error) {
        if (error instanceof TokenError) {
          container.replaceChildren(createButton('Set access token', askForToken));
          return;
        }
        console.error('KinoPub userscript failed to load the downloads!', error);
        container.replaceChildren(createButton("Can't load downloads. Retry", load));
      }
    }

    await load();
  }

  main().catch(error => console.error('Something went wrong in KinoPub userscript!', error));
})();
