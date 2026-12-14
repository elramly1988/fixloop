const list = document.getElementById('list');
const count = document.getElementById('count');

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  return res.status === 204 ? null : res.json();
}

async function render() {
  const todos = await api('/api/todos');
  list.innerHTML = '';
  for (const t of todos) {
    const li = document.createElement('li');
    if (t.done) li.className = 'done';
    li.innerHTML = `<input type="checkbox" aria-label="Done" ${t.done ? 'checked' : ''}><span></span><button aria-label="Delete">Delete</button>`;
    li.querySelector('span').textContent = t.title;
    li.querySelector('input').onchange = async (e) => {
      await api(`/api/todos/${t.id}`, { method: 'PATCH', body: JSON.stringify({ done: e.target.checked }) });
      render();
    };
    li.querySelector('button').onclick = async () => {
      await api(`/api/todos/${t.id}`, { method: 'DELETE' });
      render();
    };
    list.append(li);
  }
  const remaining = todos.length;
  count.textContent = `${remaining} item${remaining === 1 ? '' : 's'} left`;
}

document.getElementById('add').onsubmit = async (e) => {
  e.preventDefault();
  const input = document.getElementById('title');
  await api('/api/todos', { method: 'POST', body: JSON.stringify({ title: input.value }) });
  input.value = '';
  render();
};

render();
