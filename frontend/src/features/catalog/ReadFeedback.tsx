import { useLocale } from '../../shared/i18n/locale'
import { ErrorState, Loading } from '../../shared/ui/controls'
import { catalogMessage } from './read'

export function ReadFeedback({ error, retry }: { error?: unknown; retry: () => void }) {
  useLocale()

  return error ? <ErrorState retry={retry}>{catalogMessage(error)}</ErrorState> : <Loading />
}
