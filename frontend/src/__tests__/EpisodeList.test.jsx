import { render, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import EpisodeList from '../components/watch/EpisodeList'

const make = (n) => Array.from({ length: n }, (_, i) => ({ number: i + 1, title: `Ep ${i + 1}` }))

test('browsing another season does not change what is playing', () => {
  const onSelect = vi.fn()
  const { getByRole, getByLabelText } = render(
    <EpisodeList seasons={[{ number: 1, episodes: make(3) }, { number: 2, episodes: make(2) }]} activeSeason={0} activeEp={1} onSelect={onSelect} />,
  )
  fireEvent.click(getByRole('tab', { name: 'Season 2' }))
  expect(onSelect).not.toHaveBeenCalled()
  fireEvent.click(getByLabelText('Episode 2: Ep 2'))
  expect(onSelect).toHaveBeenCalledWith(1, 1)
})

test('long seasons collapse behind "Show all"', () => {
  const { getByText, queryByLabelText } = render(
    <EpisodeList seasons={[{ number: 1, episodes: make(40) }]} activeSeason={0} activeEp={20} onSelect={() => {}} />,
  )
  expect(queryByLabelText('Episode 1: Ep 1')).toBeNull()
  expect(queryByLabelText('Episode 21: Ep 21, now playing')).toBeTruthy()
  fireEvent.click(getByText('Show all 40 episodes'))
  expect(queryByLabelText('Episode 1: Ep 1')).toBeTruthy()
})

test('empty season explains itself', () => {
  const { getByText } = render(<EpisodeList seasons={[{ number: 1, episodes: [] }]} activeSeason={0} activeEp={0} onSelect={() => {}} />)
  expect(getByText(/coming soon/)).toBeTruthy()
})
