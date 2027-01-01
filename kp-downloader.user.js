// ==UserScript==
// @name         KinoPub Download button
// @namespace    http://tampermonkey/
// @version      0.1011
// @description  Injects a dropdown button to download the current episode/movie from KinoPub website
// @author       MrModest
// @match        https://*.kinopub.ru/item/view/*
// @match        https://kino.pub/item/view/*
// @match        https://*.qil.ovh/item/view/*
// @match        https://*.kkj.ovh/item/view/*
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(async function() {
  'use strict';

  const TOKEN_KEY = 'access_token'; // key in the userscript manager's storage, not the token itself

  injectLinks().catch(error => console.error('Something went wrong in KinoPub userscript!', error));

  /**
   * @typedef { import('./models').ItemResponse} ItemResponse
   * @typedef { import('./models').Item } Item
   * @typedef { import('./models').DropdownItem DropdownItem}
   */

  async function injectLinks() {
    const container = document.createElement('div');
    container.id = 'kp-downloader';
    container.style.display = 'contents'; // keep the page's own button layout
    getInjectRoot().appendChild(container);

    const media = await getMediaData(getEpisodeData().mediaId);
    if (!media) {
      container.replaceChildren(getTokenButtonEl());
      return;
    }

    const render = () => container.replaceChildren(...getDropdowns(media));
    render();
    // The new player switches episodes via history.replaceState, without reloading the page
    window.navigation?.addEventListener('currententrychange', render);
  }

  /**
   * @param {Item} media
   * @returns {Element[]}
   */
  function getDropdowns(media) {
    const isTvSeries = !!media.seasons;
    const { season, episode: number } = getEpisodeData();
    const allEpisodes = getEpisodeUrls(media);
    const episode = allEpisodes.find(e => e.season === season && e.episode === number) || allEpisodes[0];

    const options = episode.options
      .map(f => ({ 
        url: f.url,
        text: f.quality,
        filename: episode.filename
      }));

    const subtitles = episode.subtitles
      .map(s => ({
        url: s.url,
        text: s.lang,
        filename: s.filename
      }))

    const dropdowns = [getDropdownEl(options, isTvSeries ? episode.filename : 'Movie')];
    if (subtitles.length > 0) {
      dropdowns.push(getDropdownEl(subtitles, 'Subtitles'));
    }
    if (isTvSeries) {
      dropdowns.push(getDownloadBulkDropdownEl(media, '1080p', episode.season));
      if (subtitles.length > 0) {
        dropdowns.push(getDownloadSubtitlesBulkDropdownEl(media, subtitles.map(s => s.text), episode.season));
      }
    }
    return dropdowns;
  }

  function getEpisodeData() {
    const data = window.location.pathname.matchAll(/\/item\/view\/(\d+)(\/s(\d+)e(\d+))?/g).next(); // '/item/view/12939/s1e2'
    return ({
      mediaId: data.value[1],
      season: parseInt(data.value[3]) || 0,
      episode: parseInt(data.value[4]) || 1
    });
  }

  function getInjectRoot() {
    return document.querySelector('.kp-stack') // new UI
      || (document.querySelector('button[data-target="#report"]') || document.querySelector('#movie-status')).parentElement; // old UI
  }

  function getTokenButtonEl() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary';
    button.textContent = 'Set access token';
    button.addEventListener('click', () => {
      const token = (prompt('KinoPub API access token (see README)') || '').trim();
      if (token) {
        GM_setValue(TOKEN_KEY, token);
        location.reload();
      }
    });
    return button;
  }

  /**
   * @param {string} label
   * @param {string} itemsHtml
   * @returns {Element}
   */
  function createDropdown(label, itemsHtml) {
    const wrapper = document.createElement('div');

    // data-bs-toggle is for the new UI (Bootstrap 5), data-toggle for the old one (Bootstrap 4)
    wrapper.innerHTML = `
      <div class="dropdown">
        <button class="btn btn-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" data-toggle="dropdown" aria-haspopup="true" aria-expanded="false">
          ${label}
        </button>
        <div class="dropdown-menu" style="max-height: 50vh; overflow-y: auto;">
          ${itemsHtml}
        </div>
      </div>
    `;

    return wrapper.firstElementChild;
  }

  /**
   * 
   * @param {DropdownItem[]} options 
   * @param {string} name
   * @returns 
   */
  function getDropdownEl(options, name) {
    return createDropdown(`Download (${name})`, options
      .map(o => `<a class="dropdown-item" href="${o.url}" download="${o.filename}" style="font-family: monospace, monospace;">${o.text}</a>`)
      .join('\n'));
  }

  function getDownloadBulkDropdownEl(media, quality, season) {
    const downloadMeta = 'data:text/json;charset=utf-8,'

    const filename = `JDownloader2${season ? '-' + season : ''}.crawljob`;
    const jsonSeson = downloadMeta + encodeURIComponent(JSON.stringify(getCrawljobJson(media, quality, season)));
    const jsonAll = downloadMeta + encodeURIComponent(JSON.stringify(getCrawljobJson(media, quality)));

    return createDropdown('Download (.crawlJob)', `
      <a class="dropdown-item" href="${jsonSeson}" download="${filename}">Whole season (${season})</a>
      <a class="dropdown-item" href="${jsonAll}" download="${filename}">Whole TV Series</a>
    `);
  }

  /**
   * Get media by id
   * @param {Item} media
   * @param {string[]} subLangs
   * @param {number} season
   * @returns {Promise<Item>}
   */
  function getDownloadSubtitlesBulkDropdownEl(media, subLangs, season) {
    const downloadMeta = 'data:text/json;charset=utf-8,'

    const options = subLangs.map(lang => ({
      lang: lang,
      filename: `JDownloader2${season ? '-' + season : ''}-${lang}.crawljob`,
      jsonSeson: downloadMeta + encodeURIComponent(JSON.stringify(getCrawljobJsonForSubtitles(media, lang, season))),
      jsonAll: downloadMeta + encodeURIComponent(JSON.stringify(getCrawljobJsonForSubtitles(media, lang)))
    }))

    return createDropdown('Subtitles (.crawlJob)', options
      .map(o => `
        <h6 class="dropdown-header">${o.lang}</h6>
        <a class="dropdown-item" href="${o.jsonSeson}" download="${o.filename}">For whole season (${season})</a>
        <a class="dropdown-item" href="${o.jsonAll}" download="${o.filename}">For whole TV Series</a>
      `)
      .join('\n'));
  }

  /**
   * Get media by id
   * @param {number} mediaId 
   * @returns {Promise<Item|null>} null if the access token is missing or rejected
   */
  async function getMediaData(mediaId) {
    const token = GM_getValue(TOKEN_KEY, '');
    if (!token) return null;

    try {
      const r = await fetch(`https://api.service-kp.com/v1/items/${mediaId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (r.status === 401) return null;
      /** @type {ItemResponse|undefined} */
      const response = await r.json();

      if (!response || response.status !== 200) {
        throw new Error(`Request finished with status ${(response || {}).status}`, { cause: response })
      }
      return response.item;
    } catch (error) {
      console.log('Error occur when tried to fetch movie data!', error)
      throw new Error(`Can't fetch the data for movie ${mediaId}!`, { cause: error })
    }
  }

  /**
   * Get download urls with particular video quality
   * @param {Item} media
   * @returns 
   */
  function getEpisodeUrls(media) {
    const isTvSeries = !!media.seasons

    const episodes = media.seasons
      ? media.seasons.flatMap(s => s.episodes)
      : media.videos || []

    return episodes
      .flatMap(e => {
        const fileName = isTvSeries ? `s${e.snumber}e${e.number}` : encodeForbiddenChars(media.title);
        const fileExt = e.files[0].file.split('.')[1];
        let subFileExt = 'no-subs';
        if (e.subtitles.length > 0) {
            subFileExt = e.subtitles[0].file.split('.')[1];
        }

        return ({
          options: e.files.map(f => ({ 
            quality: f.quality,
            url: f.url.http 
          })),
          subtitles: distinctBy(e.subtitles, s => s.lang).map(f => ({  // choose only one option per language
            filename: `${fileName}-${f.lang}.${subFileExt}`,
            lang: f.lang,
            url: f.url
          })),
          filename: `${fileName}.${fileExt}`,
          episode: e.number,
          season: e.snumber,
          isTvSeries: isTvSeries
        })
      })
  }

  /**
   * Get `.crawljob` json for bulk download via JDownloader2
   * @param {Item} media 
   * @param {string} quality
   * @param {number|undefined} season if spesified, considers only specific season
   * @returns 
   */
  function getCrawljobJson(media, quality, season) {
    quality = quality || '1080p';
    const episodes = getEpisodeUrls(media)

    return episodes
      .filter(e => season === undefined || e.season === season)
      .map(e => 
        ({
          text: (e.options.find(f => f.quality === quality) || e.options[0]).url,
          filename: `e${e.episode}.mp4`,
          packageName: `s${e.season}`,
          autoStart: "TRUE",
          autoConfirm: "TRUE"
        })
      )
  }

  /**
   * Get `.crawljob` json for bulk download via JDownloader2
   * @param {Item} media 
   * @param {string} quality
   * @param {number|undefined} season if spesified, considers only specific season
   * @returns 
   */
  function getCrawljobJsonForSubtitles(media, subLang, season) {
    subLang = subLang || 'eng';
    const episodes = getEpisodeUrls(media)

    return episodes
      .filter(e => season === undefined || e.season === season)
      .flatMap(e => {
        const sub = e.subtitles.find(s => s.lang === subLang)
        if (!sub) return [];

        return ({
          text: sub.url,
          filename: sub.filename,
          packageName: `s${e.season}`,
          autoStart: "TRUE",
          autoConfirm: "TRUE"
        })
      })
  }

  /* Utilitis */

  /**
   * Encode forbidden chars
   * @param {string} str 
   * @returns {string} encoded string
   */
  function encodeForbiddenChars(str) {
    const forbiddenChars = /[<>:"/\\|?*]/g;
    return str.replace(forbiddenChars, '_');
  }

  /**
   * Distinct values by property
   * @template T
   * @param {T[]} array 
   * @param {function(T):any} selector
   * @returns only unique by the property elements
   */
  function distinctBy(array, selector) {
    return array.filter(
      function(el) {
        const key = selector(el);
        return !this.has(key) && this.add(key);
      },
      new Set);
  }
})();
