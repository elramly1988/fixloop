import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Tiny durable store: one JSON file, atomic writes, plus an in-process event bus
 * that the portal streams to browsers over SSE.
 */
export class Store extends EventEmitter {
  constructor(dir) {
    super();
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'bugs.json');
    this.data = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : { seq: 0, bugs: [] };
    // A crash mid-run leaves bugs "running"; put them back in the queue.
    for (const b of this.data.bugs) if (b.status === 'running') b.status = 'queued';
    this.save();
  }

  save() {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }

  list() {
    return [...this.data.bugs].reverse();
  }

  get(id) {
    return this.data.bugs.find((b) => b.id === Number(id));
  }

  create({ title, steps, expected, actual, url = '/' }) {
    if (!title?.trim() || !steps?.trim()) throw new Error('title and steps are required');
    const bug = {
      id: ++this.data.seq,
      title: title.trim(),
      steps: steps.trim(),
      expected: (expected || '').trim(),
      actual: (actual || '').trim(),
      url: url || '/',
      status: 'queued', // queued | running | fixed | failed
      createdAt: new Date().toISOString(),
      attempts: 0,
      costUsd: 0,
      events: [],
      result: null,
    };
    this.data.bugs.push(bug);
    this.save();
    this.emit('change', { type: 'bug', bug });
    return bug;
  }

  nextQueued() {
    return this.data.bugs.find((b) => b.status === 'queued');
  }

  update(id, patch) {
    const bug = this.get(id);
    Object.assign(bug, patch);
    this.save();
    this.emit('change', { type: 'bug', bug });
    return bug;
  }

  /** Append a timeline event (step started/finished, agent message, screenshot…). */
  log(id, event) {
    const bug = this.get(id);
    const e = { at: new Date().toISOString(), ...event };
    bug.events.push(e);
    this.save();
    this.emit('change', { type: 'event', id: bug.id, event: e });
    return e;
  }
}
