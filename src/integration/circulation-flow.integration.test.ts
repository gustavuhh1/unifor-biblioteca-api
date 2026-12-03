import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { FakeFirestore } from '../test-support/fake-firestore.js'

const h = vi.hoisted(() => ({ db: undefined as unknown as FakeFirestore }))

vi.mock('../config/firebase.js', () => ({ getDb: () => h.db }))
vi.mock('../middlewares/auth.js', async () => {
  const { fakeAuthenticate } = await import('../test-support/route-harness.js')
  return { authenticate: fakeAuthenticate }
})

const { FakeFirestore: Fake } =
  await import('../test-support/fake-firestore.js')
const { serveRouter } = await import('../test-support/route-harness.js')
const { loansRouter } = await import('../modules/loans/loans.routes.js')
const { deskRouter } = await import('../modules/desk/desk.routes.js')
const { invalidateCatalogCache } = await import('../shared/catalog-cache.js')
const { makeBook, makeCopy } =
  await import('../modules/catalog/__tests__/book.fixtures.js')
const { NOW, STUDENT_UID } =
  await import('../modules/loans/__tests__/loan.fixtures.js')
const { LIBRARIAN_UID, seedHolidays, seedLibrarian, seedStudent } =
  await import('../modules/desk/__tests__/desk.fixtures.js')

const server = await serveRouter([loansRouter, deskRouter])

afterAll(() => server.close())

function seedCirculation() {
  seedStudent(h.db, { activeLoanCount: 0, booksReadByYear: {} })
  seedLibrarian(h.db)
  seedHolidays(h.db, [])

  const book: Record<string, unknown> = {
    ...makeBook({
      id: 'book1',
      copiesTotal: 2,
      copiesAvailable: 2,
      queueLength: 0,
    }),
  }
  delete book.id
  h.db.put('books', 'book1', book)
  h.db.put(
    'copies',
    'copy1',
    makeCopy({ bookId: 'book1', registration: 'reg-1', status: 'available' }),
  )
  h.db.put(
    'copies',
    'copy2',
    makeCopy({ bookId: 'book1', registration: 'reg-2', status: 'available' }),
  )
}

beforeEach(() => {
  h.db = new Fake()
  invalidateCatalogCache()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  seedCirculation()
})

afterEach(() => vi.useRealTimers())

describe('integração HTTP do fluxo de circulação', () => {
  it('protege rotas de aluno e bibliotecário com 401 e 403', async () => {
    const loanRequest = {
      method: 'POST',
      path: '/loans',
      body: { bookId: 'book1' },
    } as const
    const pickup = {
      method: 'POST',
      path: '/librarian/loans/loan1/pickup',
    } as const

    await expect(server.call(loanRequest)).resolves.toMatchObject({
      status: 401,
      body: { code: 'unauthorized' },
    })
    await expect(server.call(loanRequest, 'librarian')).resolves.toMatchObject({
      status: 403,
      body: { code: 'forbidden' },
    })
    await expect(server.call(pickup)).resolves.toMatchObject({
      status: 401,
      body: { code: 'unauthorized' },
    })
    await expect(server.call(pickup, 'student')).resolves.toMatchObject({
      status: 403,
      body: { code: 'forbidden' },
    })
  })

  it('faz pedido, retirada e devolução pelas rotas reais', async () => {
    const requested = await server.call<{ id: string; status: string }>(
      {
        method: 'POST',
        path: '/loans',
        body: { bookId: 'book1' },
        uid: STUDENT_UID,
      },
      'student',
    )

    expect(requested.status).toBe(201)
    expect(requested.body.status).toBe('awaiting_pickup')
    expect(h.db.read('books', 'book1')).toMatchObject({ copiesAvailable: 1 })

    const pickedUp = await server.call<{
      loan: { status: string; dueAt: string }
    }>(
      {
        method: 'POST',
        path: `/librarian/loans/${requested.body.id}/pickup`,
        uid: LIBRARIAN_UID,
      },
      'librarian',
    )

    expect(pickedUp.status).toBe(200)
    expect(pickedUp.body.loan.status).toBe('active')
    expect(pickedUp.body.loan.dueAt).toBeTruthy()

    const returned = await server.call<{
      loan: { status: string }
      fine: unknown
    }>(
      {
        method: 'POST',
        path: `/librarian/loans/${requested.body.id}/return`,
        body: { finePaidNow: false },
        uid: LIBRARIAN_UID,
      },
      'librarian',
    )

    expect(returned.status).toBe(200)
    expect(returned.body).toMatchObject({
      loan: { status: 'returned' },
      fine: null,
    })
    expect(h.db.read('books', 'book1')).toMatchObject({ copiesAvailable: 2 })
    expect(h.db.read('users', STUDENT_UID)).toMatchObject({
      activeLoanCount: 0,
      booksReadByYear: { '2026': 1 },
    })
  })
})
