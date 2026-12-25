// Shared by the static generator and the optional browser refresh. Only link to
// articles on the author's site; never embed feed HTML, Markdown or scripts.
export const feedURL = 'https://shawt.im/feed.json';
export const archiveURL = 'https://shawt.im/notes/?project=endless-werewolf';
const indexURL = 'https://shawt.im/notes/';
const articleURL = /^https:\/\/shawt\.im\/notes\/[a-z0-9-]+\/$/;

export function latestNotes(feed, index) {
  // JSON Feed 1.1 has no project field. A mention in content_text or a shared
  // tag is not membership: join against the Blog's articleSection instead.
  const urls = new Set();
  for (const [, source] of index.matchAll(
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let json;
    try {
      json = JSON.parse(source);
    } catch {
      continue;
    }
    for (const entry of [json?.['@graph'] ?? json].flat()) {
      if (entry?.['@type'] !== 'Blog' || !Array.isArray(entry.blogPost)) continue;
      for (const post of entry.blogPost) {
        if (post?.articleSection === 'Endless Werewolf' && articleURL.test(post.url)) urls.add(post.url);
      }
    }
  }
  // A feed may contain only recent posts even as the blog index grows.
  const expected = Math.min(3, urls.size);
  const notes = [];
  for (const item of feed.items) {
    if (!urls.has(item?.url) || typeof item.title !== 'string' || !item.title.trim()) continue;
    const timestamp = Date.parse(item.date_published);
    if (!Number.isFinite(timestamp)) continue;
    const topic = Array.isArray(item.tags) && typeof item.tags[0] === 'string' ? item.tags[0] : '';
    notes.push({
      url: item.url,
      title: item.title.trim(),
      date: new Date(timestamp).toISOString().slice(0, 10),
      topic,
    });
    urls.delete(item.url);
  }
  if (!expected || notes.length < expected) throw new Error('Incomplete Endless Werewolf notes index');
  return notes.sort((a, b) => b.date.localeCompare(a.date)).slice(0, expected);
}

export async function fetchNotes() {
  const options = {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  };
  const [feed, index] = await Promise.all([fetch(feedURL, options), fetch(indexURL, options)]);
  if (!feed.ok || !index.ok) throw new Error('Engineering notes unavailable');
  return latestNotes(await feed.json(), await index.text());
}

const escape = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export function notesHTML(notes) {
  return notes
    .map(({ url, title, topic, date }) => {
      if (!articleURL.test(url)) throw new Error('Invalid notes URL');
      return `<li><a href="${escape(url)}" lang="en" hreflang="en">
      <span class="note-meta"><time datetime="${escape(date)}">${escape(date)}</time>${topic ? `<span>${escape(topic)}</span>` : ''}</span>
      <h3>${escape(title)}</h3><span class="note-arrow" aria-hidden="true">↗</span>
    </a></li>`;
    })
    .join('\n');
}

export function notesList(notes) {
  return {
    '@type': 'ItemList',
    name: 'Endless Werewolf Engineering Notes',
    itemListOrder: 'https://schema.org/ItemListOrderDescending',
    itemListElement: notes.map(({ url, title }, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: title,
      url,
    })),
  };
}

if (typeof document !== 'undefined') {
  const list = document.querySelector('#engineering-notes ol');
  // Portable archive exports and offline readers can use the baked-in list.
  if (list && location.origin === new URL(feedURL).origin) {
    fetchNotes()
      .then((notes) => {
        const schema = document.getElementById('page-data');
        const graph = JSON.parse(schema.textContent);
        const items = graph['@graph'].find((node) => node['@type'] === 'ItemList');
        if (notes.length < list.children.length || notes[0].date < list.querySelector('time').dateTime) return;
        const next = notesList(notes);
        const markup = notesHTML(notes);
        if (list.innerHTML === markup) return;
        Object.assign(items, next);
        list.innerHTML = markup;
        schema.textContent = JSON.stringify(graph).replaceAll('<', '\\u003c');
      })
      .catch(() => {
        /* Keep the last complete static edition on network or feed errors. */
      });
  }
}
