import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_FILTER, UNASSIGNED, UNLABELED, assigneeOptions, isFilterActive, taskAssignees, taskMatcher } from './filter.js'

const tasks = [
  { id: '1', title: 'Fix login page', des: 'Safari only', issueId: 'SAF-12', column: 'Todo', priority: 'high', assignee: 'Amy', labels: ['bug', 'Frontend'] },
  { id: '2', title: '更新文件', des: '加上 ＡＰＩ 說明', issueId: '', column: 'Doing', priority: 'low', assignee: '', labels: ['docs'] },
  { id: '3', title: 'Login rate limit', des: '', issueId: 'SAF-20', column: 'Done', priority: 'urgent', assignee: 'Ben' },
]
const ids = (filter) => tasks.filter(taskMatcher({ ...EMPTY_FILTER, ...filter })).map((task) => task.id)

test('an empty filter shows everything', () => {
  assert.equal(isFilterActive(EMPTY_FILTER), false)
  assert.equal(isFilterActive({ ...EMPTY_FILTER, query: '   ' }), false)
  assert.deepEqual(ids({}), ['1', '2', '3'])
})

test('the search looks in title, description, issue ID, assignee and labels', () => {
  assert.deepEqual(ids({ query: 'login' }), ['1', '3'])
  assert.deepEqual(ids({ query: 'safari' }), ['1'])
  assert.deepEqual(ids({ query: 'saf-20' }), ['3'])
  assert.deepEqual(ids({ query: 'ben' }), ['3'])
  assert.deepEqual(ids({ query: 'frontend' }), ['1'])
  assert.deepEqual(ids({ query: 'docs' }), ['2'])
  // The column name is not searched: the columns are already on screen.
  assert.deepEqual(ids({ query: 'doing' }), [])
})

test('every word must match; case and full-width forms are ignored', () => {
  assert.deepEqual(ids({ query: 'LOGIN page' }), ['1'])
  assert.deepEqual(ids({ query: 'login nothing' }), [])
  assert.deepEqual(ids({ query: 'api' }), ['2'])
})

test('assignee, priority and label narrow the search', () => {
  assert.deepEqual(ids({ assignee: 'Amy' }), ['1'])
  assert.deepEqual(ids({ assignee: UNASSIGNED }), ['2'])
  assert.deepEqual(ids({ priority: 'urgent' }), ['3'])
  assert.deepEqual(ids({ label: 'frontend' }), ['1'])
  assert.deepEqual(ids({ label: UNLABELED }), ['3'])
  assert.deepEqual(ids({ query: 'login', assignee: 'Ben' }), ['3'])
  assert.deepEqual(ids({ query: 'login', priority: 'low' }), [])
  assert.equal(isFilterActive({ ...EMPTY_FILTER, assignee: UNASSIGNED }), true)
  assert.equal(isFilterActive({ ...EMPTY_FILTER, label: UNLABELED }), true)
})

test('the assignee choices are the users list plus anyone else with a task', () => {
  assert.deepEqual(assigneeOptions(['Ben', 'Cat'], tasks), ['Ben', 'Cat', 'Amy'])
})

test('taskAssignees normalizes multi-assignee arrays and falls back to legacy single string without comma splitting', () => {
  assert.deepEqual(taskAssignees({ assignees: [' alice ', '', null, 'bob', 'alice'] }), ['alice', 'bob'])
  assert.deepEqual(taskAssignees({ assignees: [], assignee: 'stale' }), [])
  assert.deepEqual(taskAssignees({ assignee: ' Amy ' }), ['Amy'])
  assert.deepEqual(taskAssignees({ assignee: 'Doe, Jane' }), ['Doe, Jane'])
  assert.deepEqual(taskAssignees({ assignee: '   ' }), [])
  assert.deepEqual(taskAssignees(null), [])
})

test('taskMatcher and assigneeOptions handle multi-assignee GitHub tasks and comma-containing labels', () => {
  const ghTasks = [
    { id: '10', title: 'Sync issues', des: '', issueId: '#10', assignees: ['alice', 'bob'], assignee: 'alice, bob', labels: ['priority: high, urgent'] },
    { id: '11', title: 'Public mode', des: '', issueId: '#11', assignees: [], assignee: '', labels: ['bug'] },
    { id: '12', title: 'Solo task', des: '', issueId: '#12', assignees: ['charlie'], assignee: 'charlie', labels: [] },
  ]
  const matchIds = (filter) => ghTasks.filter(taskMatcher({ ...EMPTY_FILTER, ...filter })).map((t) => t.id)

  assert.deepEqual(matchIds({ assignee: 'bob' }), ['10'])
  assert.deepEqual(matchIds({ assignee: UNASSIGNED }), ['11'])
  assert.deepEqual(matchIds({ query: 'BOB' }), ['10'])
  assert.deepEqual(matchIds({ label: 'priority: high, urgent' }), ['10'])
  assert.deepEqual(matchIds({ query: 'urgent' }), ['10'])
  assert.deepEqual(assigneeOptions(['alice', 'dave'], ghTasks), ['alice', 'dave', 'bob', 'charlie'])
})
