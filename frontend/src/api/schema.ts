// Short names for the generated OpenAPI types. Never hand-write API shapes; regenerate with `npm run types`.
import type { components } from './types'

type S = components['schemas']

export type Card = S['Card']
export type CardView = S['CardView']
export type ChartFact = S['ChartFact']
export type ChartGroup = S['ChartGroup']
export type ChartItem = S['ChartItem']
export type Comment = S['Comment']
export type CommentIn = S['CommentIn']
export type DemoPatient = S['DemoPatient']
export type EventIn = S['EventIn']
export type InputPatch = S['InputPatch']
export type Job = S['Job']
export type OptionRow = S['OptionRow']
export type PcpReferral = S['PcpReferral']
export type PcpReply = S['PcpReply']
export type QueueRow = S['QueueRow']
export type ReasonOption = S['ReasonOption']
export type ReferralIn = S['ReferralIn']
export type SendIn = S['SendIn']
export type SpecialistInput = S['SpecialistInput']
export type Suggestion = S['Suggestion']
export type SuggestionIn = S['SuggestionIn']
export type Tag = S['Tag']
export type TagIn = S['TagIn']
export type TestRow = S['TestRow']
export type Urgency = S['Urgency']
export type User = S['User']
export type UserRef = S['UserRef']

export type Tier = Urgency['final']
export type CardState = CardView['state']
export type Relation = CardView['my_relation']
export type Outcome = SendIn['outcome']
export type EventType = EventIn['type']

// query enums of GET /queue
export type QueueView = 'mine' | 'tagged' | 'unassigned' | 'all'
export type QueueState = 'open' | 'sent' | 'any'
