export const PROFILE_GRAPHQL_QUERY = `
  query($username: String!) {
    user(login: $username) {
      name
      login
      bio
      company
      location
      avatarUrl
      websiteUrl
      twitterUsername
      followers { totalCount }
      following { totalCount }
      status { message emoji emojiHTML }
      url
      createdAt
      repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
      pinnedItems(first: 6, types: REPOSITORY) {
        nodes {
          ... on Repository {
            name
            nameWithOwner
            description
            url
            stargazerCount
            forkCount
            primaryLanguage { name color }
          }
        }
      }
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
              date
              color
            }
          }
        }
      }
    }
  }
`;

export const FOLLOWERS_QUERY = `
  query($username: String!, $cursor: String) {
    user(login: $username) {
      followers(first: 50, after: $cursor) {
        nodes {
          login
          name
          avatarUrl
          bio
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const FOLLOWING_QUERY = `
  query($username: String!, $cursor: String) {
    user(login: $username) {
      following(first: 50, after: $cursor) {
        nodes {
          login
          name
          avatarUrl
          bio
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const USER_PULL_REQUESTS_QUERY = `
  query ($username: String!) {
      user(login: $username) {
          pullRequests(first: 20, orderBy: {field: CREATED_AT, direction: DESC}) {
          nodes {
              id
              title
              state
              createdAt
              number
              repository {
              name
              owner { login }
              }
              comments { totalCount }
          }
          pageInfo {
              hasNextPage
              endCursor
          }
        }
    }
  }
`;

export const REPO_PULL_REQUESTS_QUERY = `
  query ($owner: String!, $name: String!, $states: [PullRequestState!]) {
    repository(owner: $owner, name: $name) {
      pullRequests(first: 50, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) {
        nodes {
          id
          number
          title
          state
          url
          headRefName
          baseRefName
          headRefOid
          baseRefOid
          createdAt
          updatedAt
          author {
            login
            avatarUrl
            ... on User {
              name
            }
          }
          comments { totalCount }
        }
      }
    }
  }
`;

export const PR_DESCRIPTION_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        id
        url
        body
        author {
          login
          avatarUrl
          ... on User {
            name
          }
        }
        changedFiles
        additions
        deletions
        mergeable
        mergeStateStatus
        headRefName
        baseRefName
        headRefOid
        baseRefOid
        viewerCanMergeAsAdmin
        viewerCanUpdate
        headRepository {
          name
          url
          owner { login }
        }
        closingIssuesReferences(first: 20) {
          nodes {
            id
            number
            title
            state
            url
            createdAt
            updatedAt
          }
        }
        reviews(first: 10) {
          nodes {
            state
            author { login avatarUrl }
          }
        }
        participants(first: 10) {
          nodes { login avatarUrl name email }
        }
        reviewRequests(first: 10) {
          nodes {
            requestedReviewer {
              ... on User {
                login
                avatarUrl
              }
            }
          }
        }
        comments(first: 30) {
          totalCount
          nodes {
            author { login }
            body
            createdAt
          }
        }
      }
    }
  }
`;

export const GET_PR_FILES_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        files(first: 100) {
          nodes {
            path
            changeType
            additions
            deletions
          }
        }
      }
    }
  }
`;

export const GET_FILE_CONTENT_QUERY = `
  query($owner: String!, $name: String!, $expression: String!) {
    repository(owner: $owner, name: $name) {
      object(expression: $expression) {
        ... on Blob {
          text
        }
      }
    }
  }
`;

export const GET_PR_COMMITS_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        commits(first: 100) {
          nodes {
            commit {
              oid
              abbreviatedOid
              message
              committedDate
              author {
                name
                avatarUrl
                user {
                  login
                }
              }
            }
          }
        }
      }
    }
  }
`;

export const GET_PR_CHECKS_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
                contexts(first: 50) {
                  nodes {
                    ... on CheckRun {
                      id
                      name
                      status
                      conclusion
                      url
                      detailsUrl
                    }
                    ... on StatusContext {
                      id
                      context
                      state
                      targetUrl
                      description
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

export const GET_PR_TIMELINE_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        id 
        timelineItems(first: 50) {
          nodes {
            __typename
            ... on PullRequestCommit {
              commit {
                oid
                message
                committedDate
                author {
                  name
                  email
                  avatarUrl
                }
              }
            }
            ... on IssueComment {
              id
              author {
                login
                avatarUrl
              }
              bodyHTML
              createdAt
              isMinimized
              minimizedReason
              reactionGroups {
                content
                users {
                  totalCount
                }
                viewerHasReacted
              }
            }
            ... on PullRequestReview {
              id
              author {
                login
                avatarUrl
              }
              state
              createdAt
              isMinimized
              minimizedReason
              reactionGroups {
                content
                users {
                  totalCount
                }
                viewerHasReacted
              }
            }
            ... on MergedEvent {
              actor {
                login
                avatarUrl
              }
              createdAt
            }
            ... on ClosedEvent {
              actor {
                login
                avatarUrl
              }
              createdAt
            }
            ... on ReopenedEvent {
              actor {
                login
                avatarUrl
              }
              createdAt
            }
          }
        }
      }
    }
  }
`;

export const APROVE_PR = `
  mutation($prId: ID!, $body: String!) {
    addPullRequestReview(input: {
      pullRequestId: $prId,
      event: APPROVE,
      body: $body
    }) {
      pullRequestReview {
        state
      }
    }
  }
`;

export const ADD_PR_COMMENT = `
  mutation ($subjectId: ID!, $body: String!) {
    addComment(input: { subjectId: $subjectId, body: $body }) {
      commentEdge {
        node {
          id
          body
          createdAt
          author { login avatarUrl }
        }
      }
    }
  }
`;

export const DELETE_PR_COMMENT = `
  mutation($id: ID!) {
    deleteIssueComment(input: { id: $id }) {
      clientMutationId
    }
  }
`;

export const HIDE_PR_COMMENT = `
  mutation ($subjectId: ID!, $reason: ReportedContentClassifiers!) {
    minimizeComment(input: { subjectId: $subjectId, classifier: $reason }) {
      minimizedComment {
        isMinimized
        minimizedReason
      }
    }
  }
`;

export const ADD_REACTION = `
  mutation ($subjectId: ID!, $content: ReactionContent!) {
    addReaction(input: { subjectId: $subjectId, content: $content }) {
      reaction {
        content
        user { login }
      }
    }
  }
`;

export const REMOVE_REACTION = `
  mutation ($subjectId: ID!, $content: ReactionContent!) {
    removeReaction(input: { subjectId: $subjectId, content: $content }) {
      reaction {
        content
      }
    }
  }
`;

export const MERGE_PR = `
  mutation MergePullRequest($prId: ID!) {
    mergePullRequest(input: { pullRequestId: $prId, mergeMethod: MERGE }) {
      pullRequest {
        state
        mergedAt
      }
    }
  }
`;

export const UPDATE_PR_ISSUES_MUTATION = `
  mutation ($pullRequestId: ID!, $issueIds: [ID!]) {
    updatePullRequest(input: { pullRequestId: $pullRequestId, issueIds: $issueIds }) {
      pullRequest {
        id
        closingIssuesReferences(first: 10) {
          nodes {
            id
            number
          }
        }
      }
    }
  }
`;

export const GET_PR_ISSUES_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        id
        closingIssuesReferences(first: 50) {
          nodes {
            id
          }
        }
      }
    }
  }
`;

export const GET_REPOSITORY_PIPELINES_QUERY = `
  query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      workflowRuns(first: 15) {
        nodes {
          id
          runNumber
          status
          conclusion
          url
          createdAt
          updatedAt
          headBranch
          workflow {
            name
          }
        }
      }
    }
  }
`;