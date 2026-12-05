import 'dotenv/config'
import express, { type Request, type Response, type NextFunction } from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import Database from 'better-sqlite3'
import { z } from 'zod'

const app = express()
const port = Number(process.env.PORT || 4000)
const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173'
const jwtSecret = process.env.JWT_SECRET || 'change-this-development-secret'
const db = new Database(process.env.SQLITE_PATH || 'life-os.sqlite')

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  start_time TEXT,
  completed INTEGER NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT 'medium',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  horizon TEXT NOT NULL DEFAULT 'short',
  deadline TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  progress INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  mood TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  deadline TEXT,
  completed INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE
);
`)

app.use(helmet())
app.use(cors({ origin: clientUrl, credentials: true }))
app.use(express.json({ limit: '1mb' }))
app.use(cookieParser())
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }))

type AuthRequest = Request & { userId?: number }

function auth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.lifeos_token
  if (!token) return res.status(401).json({ error: 'Unauthorized' })
  try {
    const payload = jwt.verify(token, jwtSecret) as { userId: number }
    req.userId = payload.userId
    next()
  } catch {
    res.status(401).json({ error: 'Unauthorized' })
  }
}

function setSession(res: Response, userId: number) {
  const token = jwt.sign({ userId }, jwtSecret, { expiresIn: '7d' })
  res.cookie('lifeos_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  })
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(72),
})

app.post('/api/auth/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid registration details' })
  const { name, email, password } = parsed.data
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
  if (existing) return res.status(409).json({ error: 'Email already registered' })
  const result = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(name, email, bcrypt.hashSync(password, 12))
  setSession(res, Number(result.lastInsertRowid))
  res.status(201).json({ user: { id: result.lastInsertRowid, name, email } })
})

app.post('/api/auth/login', (req, res) => {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1).max(72) }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid login details' })
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(parsed.data.email) as any
  if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
    return res.status(401).json({ error: 'Incorrect email or password' })
  }
  setSession(res, user.id)
  res.json({ user: { id: user.id, name: user.name, email: user.email } })
})

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('lifeos_token')
  res.json({ ok: true })
})

app.get('/api/auth/me', auth, (req: AuthRequest, res) => {
  const user = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(req.userId)
  if (!user) return res.status(401).json({ error: 'Unauthorized' })
  res.json({ user })
})

app.get('/api/dashboard', auth, (req: AuthRequest, res) => {
  const userId = req.userId!
  const today = new Date().toISOString().slice(0, 10)
  const user = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(userId)
  const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ? AND date = ? ORDER BY start_time').all(userId, today)
  const goals = db.prepare('SELECT * FROM goals WHERE user_id = ? ORDER BY deadline').all(userId)
  res.json({ user, tasks, goals })
})

const taskSchema = z.object({
  title: z.string().trim().min(1).max(120), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  start_time: z.string().nullable().optional(), priority: z.enum(['low', 'medium', 'high']).optional(),
})
app.get('/api/tasks', auth, (req: AuthRequest, res) => {
  res.json(db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY date, start_time').all(req.userId))
})
app.post('/api/tasks', auth, (req: AuthRequest, res) => {
  const parsed = taskSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid task' })
  const r = db.prepare('INSERT INTO tasks (user_id,title,date,start_time,priority) VALUES (?,?,?,?,?)')
    .run(req.userId, parsed.data.title, parsed.data.date, parsed.data.start_time ?? null, parsed.data.priority ?? 'medium')
  res.status(201).json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(r.lastInsertRowid))
})
app.patch('/api/tasks/:id', auth, (req: AuthRequest, res) => {
  const id = Number(req.params.id)
  const patch = z.object({ title: z.string().trim().min(1).max(120).optional(), completed: z.boolean().optional(), start_time: z.string().nullable().optional(), date: z.string().optional() }).safeParse(req.body)
  if (!patch.success) return res.status(400).json({ error: 'Invalid task update' })
  const existing = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(id, req.userId)
  if (!existing) return res.status(404).json({ error: 'Task not found' })
  const data = patch.data
  db.prepare(`UPDATE tasks SET title=COALESCE(?,title), completed=COALESCE(?,completed), start_time=COALESCE(?,start_time), date=COALESCE(?,date) WHERE id=?`)
    .run(data.title ?? null, data.completed === undefined ? null : Number(data.completed), data.start_time ?? null, data.date ?? null, id)
  res.json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id))
})
app.delete('/api/tasks/:id', auth, (req: AuthRequest, res) => {
  const r = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.userId)
  if (!r.changes) return res.status(404).json({ error: 'Task not found' })
  res.status(204).send()
})

const goalSchema = z.object({ title: z.string().trim().min(1).max(120), description: z.string().max(1000).optional(), horizon: z.enum(['short', 'long']), deadline: z.string().nullable().optional(), priority: z.enum(['low','medium','high']).optional(), progress: z.number().int().min(0).max(100).optional() })
app.get('/api/goals', auth, (req: AuthRequest, res) => {
  res.json(db.prepare('SELECT * FROM goals WHERE user_id = ? ORDER BY deadline').all(req.userId))
})
app.post('/api/goals', auth, (req: AuthRequest, res) => {
  const parsed = goalSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid goal' })
  const d = parsed.data
  const r = db.prepare('INSERT INTO goals (user_id,title,description,horizon,deadline,priority,progress) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, d.title, d.description ?? '', d.horizon, d.deadline ?? null, d.priority ?? 'medium', d.progress ?? 0)
  res.status(201).json(db.prepare('SELECT * FROM goals WHERE id = ?').get(r.lastInsertRowid))
})
app.patch('/api/goals/:id', auth, (req: AuthRequest, res) => {
  const parsed = goalSchema.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid goal update' })
  const existing = db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.userId)
  if (!existing) return res.status(404).json({ error: 'Goal not found' })
  const d = parsed.data
  db.prepare(`UPDATE goals SET title=COALESCE(?,title),description=COALESCE(?,description),horizon=COALESCE(?,horizon),deadline=COALESCE(?,deadline),priority=COALESCE(?,priority),progress=COALESCE(?,progress) WHERE id=?`)
    .run(d.title ?? null, d.description ?? null, d.horizon ?? null, d.deadline ?? null, d.priority ?? null, d.progress ?? null, req.params.id)
  res.json(db.prepare('SELECT * FROM goals WHERE id = ?').get(req.params.id))
})
app.delete('/api/goals/:id', auth, (req: AuthRequest, res) => {
  const r = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(req.params.id, req.userId)
  if (!r.changes) return res.status(404).json({ error: 'Goal not found' })
  res.status(204).send()
})

app.get('/api/habits', auth, (req: AuthRequest, res) => {
  const date = String(req.query.date || new Date().toISOString().slice(0, 10))
  res.json(db.prepare('SELECT * FROM habits WHERE user_id = ? AND date = ?').all(req.userId, date))
})
app.post('/api/habits', auth, (req: AuthRequest, res) => {
  const parsed = z.object({ title: z.string().trim().min(1).max(100), date: z.string() }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid habit' })
  const r = db.prepare('INSERT INTO habits (user_id,title,date) VALUES (?,?,?)').run(req.userId, parsed.data.title, parsed.data.date)
  res.status(201).json(db.prepare('SELECT * FROM habits WHERE id = ?').get(r.lastInsertRowid))
})
app.patch('/api/habits/:id', auth, (req: AuthRequest, res) => {
  const parsed = z.object({ completed: z.boolean() }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid habit update' })
  const r = db.prepare('UPDATE habits SET completed=? WHERE id=? AND user_id=?').run(Number(parsed.data.completed), req.params.id, req.userId)
  if (!r.changes) return res.status(404).json({ error: 'Habit not found' })
  res.json(db.prepare('SELECT * FROM habits WHERE id=?').get(req.params.id))
})

app.listen(port, () => console.log(`My Life OS server listening on http://localhost:${port}`))
