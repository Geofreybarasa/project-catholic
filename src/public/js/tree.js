// Builds the tree with textContent only, so names can never run as code
const box = document.getElementById('tree');
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls ?? '' });
const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error();
  return res.json();
};

async function load(list, inst, unit) {
  list.replaceChildren(el('li', 'Loading…'));
  try {
    const rows = await get(`/api/hierarchy/${inst}/children${unit ? `?unit=${unit}` : ''}`);
    list.replaceChildren(...rows.map((n) => node(n, inst)));
    if (!rows.length) list.append(el('li', 'Nothing here yet.'));
  } catch {
    const retry = el('button', 'Could not load. Try again');
    retry.onclick = () => load(list, inst, unit);
    list.replaceChildren(retry);
  }
}

function node(n, parentInst) {
  const li = el('li');
  const row = el('div', '', 'node');
  const inst = n.unit ? parentInst : n.id;
  const toggle = el('button', n.has_children ? '▶' : '•', 'toggle');
  toggle.disabled = !n.has_children;
  toggle.setAttribute('aria-label', `Open ${n.name}`);
  toggle.setAttribute('aria-expanded', 'false');
  const counts = [
    !n.unit && n.type !== 'parish' ? `${n.parishes} parishes` : '',
    !n.unit || n.type === 'outstation' ? `${n.communities} ${n.type === 'outstation' ? 'Jumuiyas' : 'communities'}` : '',
    `${n.members} members`,
  ].filter(Boolean).join(' · ');
  row.append(toggle, el('strong', n.name), el('span', n.type === 'other' ? 'group' : n.type, 'badge'));
  if (n.type === 'parish') row.append(el('span', n.priest ? `Priest: ${n.priest}` : 'No priest posted', 'hint'));
  row.append(el('span', counts, 'counts'));
  const list = el('ul');
  list.hidden = true;
  toggle.onclick = () => {
    list.hidden = !list.hidden;
    toggle.textContent = list.hidden ? '▶' : '▼';
    toggle.setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden && !list.childElementCount) load(list, inst, n.unit ? n.id : null);
  };
  li.append(row, list);
  return li;
}

if (box) {
  const root = box.dataset.root;
  load(box.querySelector('ul'), root);
  const results = document.getElementById('tree-results');
  let timer;
  document.getElementById('tree-search').oninput = (e) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = e.target.value.trim();
      if (q.length < 2) return results.replaceChildren();
      try {
        const rows = await get(`/api/hierarchy/${root}/search?q=${encodeURIComponent(q)}`);
        results.replaceChildren(...(rows.length ? rows : [{ name: 'No match' }]).map((r) =>
          el('li', [r.name, r.type && `(${r.type})`, r.within && `in ${r.within}`].filter(Boolean).join(' '))));
      } catch {
        results.replaceChildren(el('li', 'Search failed.'));
      }
    }, 300);
  };
}
