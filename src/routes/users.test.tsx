import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { generateInitialPassword } from './users'

function serveUsers(users: Array<Record<string, unknown>>) {
  server.use(http.get('/auth/admin/list-users', () => HttpResponse.json({ users, total: users.length })))
}

const admin = { id: 'a1', name: 'Saltbo', email: 'saltbo@example.com', role: 'admin', mustChangePassword: false }

describe('Users', () => {
  it('adds a member with an initial password and shows what to hand over', async () => {
    const users = [admin]
    let created: Record<string, unknown> | undefined
    serveUsers(users)
    server.use(
      http.post('/auth/admin/create-user', async ({ request }) => {
        created = (await request.json()) as Record<string, unknown>
        if (created.email === 'taken@example.com') {
          return HttpResponse.json({ code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' }, { status: 400 })
        }
        users.push({ id: 'm1', name: 'Mama', email: 'mama@example.com', role: 'user', mustChangePassword: true })
        return HttpResponse.json({ user: users.at(-1) })
      }),
    )
    renderApp('/admin/users')

    fireEvent.click(await screen.findByRole('button', { name: 'Add member' }))
    const dialog = await screen.findByRole('dialog')
    const password = within(dialog).getByLabelText('Initial password') as HTMLInputElement
    expect(password.value).toMatch(/^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$/)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await within(dialog).findByText('Enter a name')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter a complete email address')).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Mama' } })
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'taken@example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await within(dialog).findByText('This email already has an account')).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'Mama@Example.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await within(dialog).findByText('Mama added')).toBeInTheDocument()
    expect(created).toEqual({ name: 'Mama', email: 'mama@example.com', password: password.value, role: 'user' })
    expect(within(dialog).getByText('mama@example.com')).toBeInTheDocument()
    expect(within(dialog).getByText(password.value)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText(/Waiting for first sign-in/)).toBeInTheDocument()
  })

  it("resets a member's password to a new initial one", async () => {
    let reset: unknown
    serveUsers([
      admin,
      { id: 'm1', name: 'Mama', email: 'mama@example.com', role: 'user', mustChangePassword: false },
    ])
    server.use(
      http.post('/auth/admin/set-user-password', async ({ request }) => {
        reset = await request.json()
        return HttpResponse.json({ status: true })
      }),
    )
    renderApp('/admin/users')

    fireEvent.click(await screen.findByRole('button', { name: 'Reset password' }))
    const dialog = await screen.findByRole('dialog')
    const password = (within(dialog).getByLabelText('Initial password') as HTMLInputElement).value
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset password' }))
    await waitFor(() => expect(reset).toEqual({ userId: 'm1', newPassword: password }))
    expect(await within(dialog).findByText(password)).toBeInTheDocument()
  })
})

it('generates initial passwords of four letter groups', () => {
  expect(generateInitialPassword()).toMatch(/^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$/)
  expect(generateInitialPassword()).not.toBe(generateInitialPassword())
})
