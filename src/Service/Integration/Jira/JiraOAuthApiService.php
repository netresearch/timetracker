<?php

/*
 * Copyright (c) 2025-2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Service\Integration\Jira;

use App\Dto\Jira\JiraAuthorizationRequest;
use App\Dto\Jira\JiraIssue;
use App\Dto\Jira\JiraIssueKeySearchResult;
use App\Dto\Jira\JiraSearchResult;
use App\Dto\Jira\JiraUserIdentity;
use App\Dto\Jira\JiraWorkLog;
use App\Entity\Activity;
use App\Entity\Entry;
use App\Entity\Project;
use App\Entity\TicketSystem;
use App\Entity\User;
use App\Entity\UserTicketsystem;
use App\Exception\Integration\Jira\JiraApiException;
use App\Exception\Integration\Jira\JiraApiInvalidResourceException;
use App\Exception\Integration\Jira\JiraApiUnauthorizedException;
use App\Repository\EntryRepository;
use App\Service\Security\TokenEncryptionService;
use DateTime;
use DateTimeImmutable;
use Doctrine\Persistence\ManagerRegistry;
use Exception;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\GuzzleException;
use GuzzleHttp\Handler\CurlHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Subscriber\Oauth\Oauth1;
use JsonException;
use Psr\Http\Message\ResponseInterface;
use SensitiveParameter;
use stdClass;
use Symfony\Component\Routing\Generator\UrlGeneratorInterface;
use Symfony\Component\Routing\RouterInterface;
use Throwable;
use UnexpectedValueException;

use function assert;
use function count;
use function is_array;
use function is_numeric;
use function is_object;
use function is_string;
use function sprintf;

use const JSON_THROW_ON_ERROR;

/**
 * Jira OAuth API service responsible for OAuth handshake and Jira REST operations.
 */
class JiraOAuthApiService
{
    protected const string EPIC_PARENT_FIELD = '"Epic Link"';

    /** Defensive cap on issue-search pagination (ADR-023 read path 2) — an API that never advances stops here. */
    protected const int MAX_SEARCH_PAGES = 100;

    private const string MSG_RESOURCE_NOT_AVAILABLE = '404 - Resource is not available: (';

    private const string MSG_UNKNOWN_GUZZLE_EXCEPTION = 'Unknown Guzzle exception: ';

    protected string $oAuthCallbackUrl;

    protected string $jiraApiUrl = '/rest/api/latest/';

    protected string $oAuthRequestUrl = '/plugins/servlet/oauth/request-token';

    protected string $oAuthAccessUrl = '/plugins/servlet/oauth/access-token';

    protected string $oAuthAuthUrl = '/plugins/servlet/oauth/authorize';

    /** @var Client[] */
    protected array $clients = [];

    public function __construct(
        protected User $user,
        protected TicketSystem $ticketSystem,
        protected ManagerRegistry $managerRegistry,
        protected RouterInterface $router,
        protected TokenEncryptionService $tokenEncryptionService,
    ) {
        $this->oAuthCallbackUrl = $router->generate('jiraOAuthCallback', [], UrlGeneratorInterface::ABSOLUTE_URL);
    }

    /**
     * Returns a HTTP client preconfigured for OAuth request token retrieval.
     *
     * @throws JiraApiException
     */
    protected function getFetchRequestTokenClient(): Client
    {
        return $this->getClient('new');
    }

    /**
     * Returns a HTTP client preconfigured for OAuth access token retrieval.
     *
     * @throws JiraApiException
     */
    protected function getFetchAccessTokenClient(#[SensitiveParameter] string $oAuthRequestToken): Client
    {
        return $this->getClient('request', $oAuthRequestToken);
    }

    /**
     * Returns a HTTP client preconfigured for OAuth communication.
     *
     * @param string      $tokenMode  user|new|request
     * @param string|null $oAuthToken Request token when supplied
     *
     * @throws JiraApiException
     */
    protected function getClient(string $tokenMode = 'user', #[SensitiveParameter] ?string $oAuthToken = null): Client
    {
        if ('user' === $tokenMode) {
            $oAuthTokenSecret = $this->getTokenSecret();
            $oAuthToken = $this->getToken();
            if ('' === $oAuthToken && '' === $oAuthTokenSecret) {
                $this->throwUnauthorizedRedirect();
            }
        } elseif ('new' === $tokenMode) {
            $oAuthToken = '';
            $oAuthTokenSecret = '';
        } elseif ('request' === $tokenMode) {
            $oAuthTokenSecret = '';
        } else {
            throw new UnexpectedValueException('Invalid token mode: ' . $tokenMode);
        }

        $key = $oAuthToken . $oAuthTokenSecret;

        if (isset($this->clients[$key])) {
            return $this->clients[$key];
        }

        $curlHandler = new CurlHandler();
        $handlerStack = HandlerStack::create($curlHandler);

        $oauthConfig = [
            'consumer_key' => $this->getOAuthConsumerKey(),
            'consumer_secret' => $this->getOAuthConsumerSecret(),
            'token_secret' => $oAuthTokenSecret,
            'request_method' => Oauth1::REQUEST_METHOD_QUERY,
            'signature_method' => Oauth1::SIGNATURE_METHOD_RSA,
            'private_key_file' => $this->getPrivateKeyFile(),
            'private_key_passphrase' => '',
        ];
        // A null token is left out, as before: Oauth1 omits unset parameters,
        // while an empty string would sign an empty oauth_token.
        if (null !== $oAuthToken) {
            $oauthConfig['token'] = $oAuthToken;
        }

        $oauth1 = new Oauth1($oauthConfig);
        $handlerStack->push($oauth1);

        $this->clients[$key] = new Client([
            'base_uri' => $this->getJiraApiUrl(),
            'handler' => $handlerStack,
            'auth' => 'oauth',
        ]);

        return $this->clients[$key];
    }

    /**
     * Returns path to private key file.
     *
     * @throws JiraApiException
     */
    protected function getPrivateKeyFile(): string
    {
        $certificate = $this->getOAuthConsumerSecret();

        if (is_file($certificate)) {
            return $certificate;
        }

        $keyFileHeader = '-----BEGIN PRIVATE KEY-----';

        if (str_starts_with($certificate, $keyFileHeader)) {
            return $this->getTempKeyFile($certificate);
        }

        throw new JiraApiException('Invalid certificate, fix your certificate information in ticket system settings for: "' . $this->ticketSystem->getName() . '"', 1541160391);
    }

    /**
     * Returns temp key file name.
     */
    protected function getTempKeyFile(string $certificate): string
    {
        $keyFile = $this->getTempFile();
        file_put_contents($keyFile, $certificate);

        return $keyFile;
    }

    /**
     * Returns temp file name.
     */
    protected function getTempFile(): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'TTT');
        if (false === $tmp) {
            throw new JiraApiException('Failed to create temporary file');
        }

        return $tmp;
    }

    /**
     * Fetches and Stores Jira access token.
     *
     * @throws JiraApiException
     */
    public function fetchOAuthAccessToken(#[SensitiveParameter] string $oAuthRequestToken, #[SensitiveParameter] string $oAuthVerifier): void
    {
        try {
            if ('denied' === $oAuthVerifier) {
                $this->recordDeniedAuthorization();
            } else {
                $response = $this->getFetchAccessTokenClient($oAuthRequestToken)->post(
                    $this->getOAuthAccessUrl() . '?oauth_verifier=' . urlencode($oAuthVerifier),
                );
                $this->extractTokens($response);
            }
        } catch (Throwable $throwable) {
            throw new JiraApiException($throwable->getMessage(), (int) $throwable->getCode());
        }
    }

    /**
     * The user declined the authorization in Jira. A stored access token stays
     * as it is: the user may have clicked "Reconnect" and then "Deny", and
     * wiping the token here would silently stop a working sync. Only a user
     * without a token gets the opt-out recorded, which keeps TimeTracker from
     * asking again on each sync.
     */
    protected function recordDeniedAuthorization(): void
    {
        if ('' !== $this->getToken()) {
            return;
        }

        $this->storeToken('', '', true);
    }

    /**
     * Returns the URL where the user authorizes TimeTracker in Jira.
     *
     * @throws JiraApiException
     */
    public function getAuthorizationUrl(): string
    {
        return $this->createAuthorizationRequest()->url;
    }

    /**
     * Starts the authorization (the "connect Jira" action): fetches a request
     * token and returns the authorize URL together with that token, which the
     * caller binds to the user's session for the callback to check. Stores
     * nothing: the stored access token is replaced only by the OAuth callback
     * after the user approved.
     *
     * @throws JiraApiException
     */
    public function createAuthorizationRequest(): JiraAuthorizationRequest
    {
        $requestToken = $this->fetchOAuthRequestToken();

        return new JiraAuthorizationRequest($this->getOAuthAuthUrl($requestToken), $requestToken);
    }

    /**
     * Fetches a request token from Jira and returns it.
     *
     * The request token is not written to users_ticket_systems: it is not
     * authorized yet, and storing it would replace a still-valid access token
     * (#911). The OAuth callback carries it back as `oauth_token`; with
     * RSA-SHA1 signing the exchange does not need its secret.
     *
     * @throws JiraApiException
     */
    protected function fetchOAuthRequestToken(): string
    {
        try {
            $response = $this->getFetchRequestTokenClient()->post(
                $this->getOAuthRequestUrl() . '?oauth_callback=' . urlencode($this->getOAuthCallbackUrl()),
            );

            return $this->parseTokens($response)['oauth_token'];
        } catch (Throwable $throwable) {
            throw new JiraApiException($throwable->getMessage(), (int) $throwable->getCode(), null, $throwable);
        }
    }

    /**
     * Parses an access-token response and stores the token as the user's access token.
     *
     * @throws JiraApiException
     *
     * @return array{oauth_token_secret:string,oauth_token:string}
     */
    protected function extractTokens(ResponseInterface $response): array
    {
        $tokenData = $this->parseTokens($response);

        return $this->storeToken($tokenData['oauth_token_secret'], $tokenData['oauth_token']);
    }

    /**
     * Parses an OAuth token response without storing anything.
     *
     * @throws JiraApiException when the response carries no token
     *
     * @return array{oauth_token_secret:string,oauth_token:string}
     */
    protected function parseTokens(ResponseInterface $response): array
    {
        $body = (string) $response->getBody();

        $tokenRaw = [];
        parse_str($body, $tokenRaw);

        if ([] === $tokenRaw) {
            throw new JiraApiException('An unknown error occurred while requesting OAuth token.', 1541147716);
        }

        $secret = is_string($tokenRaw['oauth_token_secret'] ?? null) ? $tokenRaw['oauth_token_secret'] : '';
        $token = is_string($tokenRaw['oauth_token'] ?? null) ? $tokenRaw['oauth_token'] : '';

        if ('' === $token) {
            // A body without a token (e.g. "oauth_problem=…") must not be stored
            // over a working access token as an empty one.
            throw new JiraApiException('The OAuth response contained no token.', 1541147717);
        }

        return [
            'oauth_token_secret' => $secret,
            'oauth_token' => $token,
        ];
    }

    /**
     *  Updates Jira work log entries to all user entries and the set ticket system.
     */
    public function updateAllEntriesJiraWorkLogs(): void
    {
        $this->updateEntriesJiraWorkLogsLimited();
    }

    /**
     * Updates Jira work log entries to a set number of user entries and the set ticket system
     * (entries ordered by date, time desc).
     */
    public function updateEntriesJiraWorkLogsLimited(?int $entryLimit = null): void
    {
        if (!$this->checkUserTicketSystem()) {
            return;
        }

        $objectManager = $this->managerRegistry->getManager();
        $objectRepository = $this->managerRegistry->getRepository(Entry::class);
        assert($objectRepository instanceof EntryRepository);
        $entries = $objectRepository->findByUserAndTicketSystemToSync((int) $this->user->getId(), (int) $this->ticketSystem->getId(), $entryLimit ?? 50);

        foreach ($entries as $entry) {
            try {
                $this->updateEntryJiraWorkLog($entry);
                $objectManager->persist($entry);
            } catch (Exception) {
                // Best effort: one entry's failed worklog sync must not abort
                // the batch; the finally still flushes the others.
            } finally {
                $objectManager->flush();
            }
        }
    }

    /**
     * Create or update Jira work log entry.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function updateEntryJiraWorkLog(Entry $entry): void
    {
        $sTicket = $entry->getTicket();
        if ('' === $sTicket || '0' === $sTicket) {
            return;
        }

        if (!$this->checkUserTicketSystem()) {
            return;
        }

        if (!$this->doesTicketExist($sTicket)) {
            return;
        }

        if (0 === $entry->getDuration()) {
            // delete possible old work log entry
            $this->deleteEntryJiraWorkLog($entry);

            // without duration we do not add any work log entry as Jira complains
            return;
        }

        if (null !== $entry->getWorklogId() && !$this->doesWorkLogExist($sTicket, $entry->getWorklogId())) {
            $entry->setWorklogId(null);
        }

        $arData = [
            'comment' => $this->getTicketSystemWorkLogComment($entry),
            'started' => $this->getTicketSystemWorkLogStartDate($entry),
            'timeSpentSeconds' => $entry->getDuration() * 60,
        ];

        $workLogId = $entry->getWorklogId();
        if (null !== $workLogId) {
            $response = $this->put(
                sprintf(JiraWorkLogService::WORKLOG_ITEM_URL_TEMPLATE, $sTicket, $workLogId),
                $arData,
            );
        } else {
            $response = $this->post(sprintf('issue/%s/worklog', $sTicket), $arData);
        }

        $workLog = JiraWorkLog::fromApiResponse($response);

        if (!$workLog->hasValidId()) {
            throw new JiraApiException('Unexpected response from Jira when updating worklog', 500);
        }

        $entry->setWorklogId($workLog->id);
        $entry->setSyncedToTicketsystem(true);
    }

    /**
     * Creates a work log entry for the given entry in JIRA.
     * This is an alias for updateEntryJiraWorkLog to maintain backward compatibility.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function createEntryJiraWorkLog(Entry $entry): void
    {
        $this->updateEntryJiraWorkLog($entry);
    }

    /**
     * Removes Jira workLog entry. When the entry's ticket does not hold it, the worklog is
     * looked up on this Jira (findEntryWorklog) and deleted where it is.
     *
     * @throws JiraApiException when the delete or the lookup fails; the id stays set
     * @throws JsonException    when a response body is not JSON
     *
     * @return bool whether this Jira confirmed the worklog is gone (deleted, or not found);
     *              false when no delete was attempted
     */
    public function deleteEntryJiraWorkLog(Entry $entry): bool
    {
        $sTicket = $entry->getTicket();
        if ('' === $sTicket || '0' === $sTicket) {
            return false;
        }

        $worklogId = $entry->getWorklogId();
        if (null === $worklogId || $worklogId <= 0) {
            return false;
        }

        if (!$this->checkUserTicketSystem()) {
            return false;
        }

        try {
            $this->deleteIssueWorklog($sTicket, $worklogId);
        } catch (JiraApiInvalidResourceException) {
            // Not on this ticket. It may sit on another issue of this Jira, left there
            // by a move that stopped half-way (#941): delete it there.
            $found = $this->findEntryWorklog($entry);
            if (!$found instanceof JiraWorkLog) {
                // Not this entry's worklog on this Jira. The id stays set: the worklog
                // may live on another ticket system the caller still tries.
                return true;
            }

            $this->deleteIssueWorklog((string) $found->issueId, $worklogId);
        }

        $entry->setWorklogId(null);

        return true;
    }

    /**
     * Whether worklogs are written to this Jira for this user: the ticket system books
     * time and the user has not opted out of the connection. The write path checks the
     * same and silently writes nothing when it fails.
     */
    public function canWriteWorklogs(): bool
    {
        return $this->checkUserTicketSystem();
    }

    /**
     * Deletes one worklog of one issue.
     *
     * @param string $issueIdOrKey the issue key, or the numeric issue id Jira reports
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException when the issue holds no such worklog
     * @throws JsonException                   when a response body is not JSON
     */
    public function deleteIssueWorklog(string $issueIdOrKey, int $worklogId): void
    {
        $this->delete(sprintf(JiraWorkLogService::WORKLOG_ITEM_URL_TEMPLATE, $issueIdOrKey, $worklogId));
    }

    /**
     * Finds the entry's worklog on this Jira by its id, on whichever issue it sits
     * (POST worklog/list). Only a worklog that is provably the entry's counts: the token
     * owner is its author, and its start and duration are the ones the write path books
     * for this entry. Worklog ids are unique per Jira instance only, so the same number
     * on another instance (a project booking on an internal and an external Jira) is an
     * unrelated worklog, and a caller must never delete it.
     *
     * Null means "absent": Jira does not list the id, or the listed worklog is not
     * provably the entry's. Jira also leaves out worklogs the user may not see, so
     * absent can mean "not visible to this user". Treating that as absent is no worse
     * than before this lookup existed, when every 404 counted as gone.
     *
     * @throws JiraApiException when the lookup fails or its answer settles nothing (not a
     *                          list, another worklog, no issue id): the location is unknown
     * @throws JsonException    when a response body is not JSON
     */
    public function findEntryWorklog(Entry $entry): ?JiraWorkLog
    {
        $worklogId = $entry->getWorklogId();
        if (null === $worklogId || $worklogId <= 0) {
            return null;
        }

        $listed = $this->getResponseArray('worklog/list', ['ids' => [$worklogId]]);
        if ([] === $listed) {
            return null;
        }

        $workLog = JiraWorkLog::fromApiResponse($listed[0]);
        if (1 !== count($listed) || $workLog->id !== $worklogId || null === $workLog->issueId || '' === $workLog->issueId) {
            throw new JiraApiException('Unexpected response from Jira when looking up worklog ' . $worklogId, 500);
        }

        return $this->isEntryWorklog($entry, $workLog) ? $workLog : null;
    }

    /**
     * Whether a worklog is the one the write path booked for this entry.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     */
    private function isEntryWorklog(Entry $entry, JiraWorkLog $workLog): bool
    {
        if ($workLog->timeSpentSeconds !== $entry->getDuration() * 60 || null === $workLog->started) {
            return false;
        }

        try {
            $started = new DateTimeImmutable($workLog->started);
        } catch (Exception) {
            return false;
        }

        $booked = new DateTimeImmutable($this->getTicketSystemWorkLogStartDate($entry));
        if ($started->getTimestamp() !== $booked->getTimestamp()) {
            return false;
        }

        return $this->getMyself()->matchesWorklogAuthor($workLog);
    }

    /**
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function createTicket(Entry $entry): mixed
    {
        $project = $entry->getProject();
        if (!$project instanceof Project) {
            throw new JiraApiException('Entry has no project', 400);
        }

        return $this->post(
            'issue/',
            [
                'fields' => [
                    'project' => [
                        // The setting may list several keys; a new mirror
                        // issue goes into the first one (#935).
                        'key' => $project->getInternalJiraProjectKeys()[0] ?? '',
                    ],
                    'summary' => $entry->getTicket(),
                    'description' => $entry->getTicketSystemIssueLink(),
                    'issuetype' => [
                        'name' => 'Task',
                    ],
                ],
            ],
        );
    }

    /**
     * we use POST to support very large queries.
     *
     * @param array<int, string> $fields
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function searchTicket(string $jql, array $fields, int $limit = 1, int $startAt = 0): mixed
    {
        return $this->post(
            'search/',
            [
                'jql' => $jql,
                'fields' => $fields,
                'maxResults' => $limit,
                'startAt' => $startAt,
            ],
        );
    }

    /**
     * Checks existence of a ticket in Jira.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     */
    public function doesTicketExist(string $sTicket): bool
    {
        return $this->doesResourceExist(sprintf('issue/%s', $sTicket));
    }

    /**
     * Get an array of ticket numbers that are subtickets of the given issue.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     *
     * @return list<string>
     */
    public function getSubtickets(string $sTicket): array
    {
        if (!$this->doesTicketExist($sTicket)) {
            return [];
        }

        $response = $this->get('issue/' . $sTicket);

        // Convert response to DTO
        if (!is_object($response)) {
            return [];
        }

        $ticket = JiraIssue::fromApiResponse($response);
        $subtickets = $ticket->subtaskKeys;

        // Check for epic type tickets
        if ($ticket->isEpic()) {
            return array_merge($subtickets, $this->getEpicSubtickets($sTicket));
        }

        return $subtickets;
    }

    /**
     * Reads all worklogs of one issue (ADR-023 read path 3).
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     *
     * @return list<JiraWorkLog>
     */
    public function getIssueWorklogs(string $issueKey): array
    {
        $workLogs = [];
        $startAt = 0;

        do {
            $response = $this->get(sprintf('issue/%s/worklog?maxResults=1000&startAt=%d', $issueKey, $startAt));

            if (!is_object($response) || !isset($response->worklogs) || !is_array($response->worklogs)) {
                return $workLogs;
            }

            $pageSize = 0;
            foreach ($response->worklogs as $workLog) {
                ++$pageSize;
                if (is_object($workLog)) {
                    $workLogs[] = JiraWorkLog::fromApiResponse($workLog);
                }
            }

            $total = isset($response->total) && is_numeric($response->total) ? (int) $response->total : null;
            $startAt += $pageSize;
        } while ($pageSize > 0 && null !== $total && $startAt < $total);

        return $workLogs;
    }

    /**
     * JQL search returning issue keys only, paginated over `startAt` until exhausted
     * (ADR-023 read path 2). `truncated` is only set if the defensive page cap is hit
     * with results still pending — the normal path fetches every page.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function searchIssueKeysWithWorklogs(string $jql, int $limit = 500): JiraIssueKeySearchResult
    {
        $keys = [];
        $startAt = 0;
        $truncated = false;

        for ($page = 0;; ++$page) {
            $response = $this->searchTicket($jql, ['key'], $limit, $startAt);

            $pageCount = $this->issueCount($response);
            foreach ($this->extractIssueKeys($response) as $key) {
                $keys[] = $key;
            }
            $total = $this->extractTotal($response);
            $startAt += $pageCount;

            // A short page is the last page (also covers a missing/absent total).
            if ($pageCount < $limit) {
                break;
            }

            // Reached the known total.
            if (null !== $total && $startAt >= $total) {
                break;
            }

            // Defensive stop against a misbehaving API that never advances/terminates.
            if ($page + 1 >= self::MAX_SEARCH_PAGES) {
                $truncated = true;
                break;
            }
        }

        return new JiraIssueKeySearchResult($keys, $truncated);
    }

    /**
     * Pull the string issue keys out of a JQL-search response, tolerating any shape.
     *
     * @return list<string>
     */
    protected function extractIssueKeys(mixed $response): array
    {
        $keys = [];
        if (is_object($response) && isset($response->issues) && is_array($response->issues)) {
            foreach ($response->issues as $issue) {
                if (is_object($issue) && isset($issue->key) && is_string($issue->key)) {
                    $keys[] = $issue->key;
                }
            }
        }

        return $keys;
    }

    /**
     * Number of issues on a search page (independent of key validity) — drives short-page detection.
     */
    protected function issueCount(mixed $response): int
    {
        return is_object($response) && isset($response->issues) && is_array($response->issues)
            ? count($response->issues)
            : 0;
    }

    /**
     * The offset-search `total`, or null when the endpoint omits it (e.g. Cloud `search/jql`).
     */
    protected function extractTotal(mixed $response): ?int
    {
        return is_object($response) && isset($response->total) && is_numeric($response->total)
            ? (int) $response->total
            : null;
    }

    /**
     * The Jira account behind the current token (GET myself) — for author filtering.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function getMyself(): JiraUserIdentity
    {
        $response = $this->get('myself');

        return JiraUserIdentity::fromApiResponse(is_object($response) ? $response : new stdClass());
    }

    /**
     * Single worklog read — the lease comparand (ADR-023 §1). Null when the worklog is gone.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     */
    public function getIssueWorklog(string $issueKey, int $worklogId): ?JiraWorkLog
    {
        try {
            $response = $this->get(sprintf(JiraWorkLogService::WORKLOG_ITEM_URL_TEMPLATE, $issueKey, $worklogId));
        } catch (JiraApiInvalidResourceException) {
            return null;
        }

        return is_object($response) ? JiraWorkLog::fromApiResponse($response) : null;
    }

    /**
     * GET a tenant-absolute path (leading slash) through the OAuth1-signed
     * client, bypassing the /rest/api/latest/ base so sibling REST namespaces
     * on the same tenant — notably Tempo's /rest/tempo-accounts/… (ADR-026) —
     * are reachable with the same token. Guzzle resolves an absolute path
     * against the base host, replacing the base path; the OAuth1 middleware
     * signs the effective URL. Returns the json-decoded body (an object or a
     * list, depending on the endpoint).
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    public function getFromTenant(string $absolutePath): mixed
    {
        try {
            $response = $this->getClient()->request('GET', $absolutePath);
        } catch (GuzzleException $guzzleException) {
            if (401 === $guzzleException->getCode()) {
                $this->throwUnauthorizedRedirect();
            }

            if (404 === $guzzleException->getCode()) {
                throw new JiraApiInvalidResourceException(self::MSG_RESOURCE_NOT_AVAILABLE . $absolutePath . ')', 404, null, $guzzleException);
            }

            throw new JiraApiException(self::MSG_UNKNOWN_GUZZLE_EXCEPTION . $guzzleException->getMessage(), $guzzleException->getCode(), null, $guzzleException);
        }

        return json_decode((string) $response->getBody(), false, 512, JSON_THROW_ON_ERROR);
    }

    /**
     * Fetch a Jira project's id, name and (optional) category name via the
     * OAuth1-signed client, for ADR-026 customer derivation. Null when the key
     * is not a project (404) or the response lacks a usable id/name.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     *
     * @return array{id: int, name: string, categoryName: string|null}|null
     */
    public function getProjectInfo(string $key): ?array
    {
        try {
            $response = $this->get(sprintf('project/%s', $key));
        } catch (JiraApiInvalidResourceException) {
            return null;
        }

        if (!is_object($response) || !isset($response->id, $response->name)
            || !is_numeric($response->id) || !is_string($response->name)) {
            return null;
        }

        $categoryName = null;
        if (isset($response->projectCategory)
            && is_object($response->projectCategory)
            && isset($response->projectCategory->name)
            && is_string($response->projectCategory->name)) {
            $categoryName = $response->projectCategory->name;
        }

        return [
            'id' => (int) $response->id,
            'name' => $response->name,
            'categoryName' => $categoryName,
        ];
    }

    /**
     * Collects the issues linked to an epic including their nested subtasks.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     *
     * @return list<string>
     */
    private function getEpicSubtickets(string $sTicket): array
    {
        $epicSearchResponse = $this->searchTicket(static::EPIC_PARENT_FIELD . ' = ' . $sTicket, ['key', 'subtasks'], 100);

        if (!is_object($epicSearchResponse)) {
            return [];
        }

        $subtickets = [];
        $epicSearchResult = JiraSearchResult::fromApiResponse($epicSearchResponse);

        foreach ($epicSearchResult->issues as $epicSubtask) {
            if (null !== $epicSubtask->key) {
                $subtickets[] = $epicSubtask->key;

                // Add nested subtasks
                foreach ($epicSubtask->subtaskKeys as $nestedKey) {
                    $subtickets[] = $nestedKey;
                }
            }
        }

        return $subtickets;
    }

    /**
     * Checks existence of a work log entry in Jira.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     */
    protected function doesWorkLogExist(string $sTicket, int $workLogId): bool
    {
        return $this->doesResourceExist(sprintf(JiraWorkLogService::WORKLOG_ITEM_URL_TEMPLATE, $sTicket, $workLogId));
    }

    /**
     * Checks existence of a Jira resource.
     *
     * @throws JiraApiException
     * @throws JsonException    when a response body is not JSON
     */
    protected function doesResourceExist(string $url): bool
    {
        try {
            $this->get($url);
        } catch (JiraApiInvalidResourceException) {
            return false;
        }

        return true;
    }

    /**
     * Execute GET request and return response as simple object.
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    protected function get(string $url): mixed
    {
        return $this->getResponse('GET', $url);
    }

    /**
     * Execute POST request and return response as simple object.
     *
     * @param array<string, mixed> $data
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    protected function post(string $url, array $data = []): object
    {
        return $this->getResponse('POST', $url, $data);
    }

    /**
     * Execute PUT request and return response as simple object.
     *
     * @param array<string, mixed> $data
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    protected function put(string $url, array $data = []): object
    {
        return $this->getResponse('PUT', $url, $data);
    }

    /**
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    protected function delete(string $url): object
    {
        return $this->getResponse('DELETE', $url);
    }

    /**
     * Get Response of Jira-API request.
     *
     * @param array<string, mixed> $data
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     */
    protected function getResponse(string $method, string $url, array $data = []): object
    {
        $additionalParameter = [];
        if ([] !== $data) {
            $additionalParameter = [
                'headers' => [
                    'Content-Type' => 'application/json',
                ],
                'body' => json_encode($data, JSON_THROW_ON_ERROR),
            ];
        }

        try {
            $response = $this->getClient()->request($method, $url, $additionalParameter);
        } catch (GuzzleException $guzzleException) {
            if (401 === $guzzleException->getCode()) {
                $this->throwUnauthorizedRedirect();
            } elseif (404 === $guzzleException->getCode()) {
                $message = self::MSG_RESOURCE_NOT_AVAILABLE . $url . ')';
                throw new JiraApiInvalidResourceException($message, 404, null, $guzzleException);
            } else {
                throw new JiraApiException(self::MSG_UNKNOWN_GUZZLE_EXCEPTION . $guzzleException->getMessage(), $guzzleException->getCode(), null, $guzzleException);
            }
        }

        // A worklog DELETE answers 204 No Content; decoding that empty body would throw after
        // the request already succeeded. Only a 204 may be empty: an empty 200 on a read (a
        // proxy or gateway page) must still fail, or callers would take it as "no data" —
        // the worklog sync would then see no remote worklogs and delete local entries.
        $body = (string) $response->getBody();
        if ('' === $body && 204 === $response->getStatusCode()) {
            return new stdClass();
        }

        $decoded = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        if (!is_object($decoded)) {
            throw new JiraApiException('Unexpected non-object response from Jira API', 500);
        }

        return $decoded;
    }

    /**
     * Like getResponse(), for endpoints returning a JSON array (e.g. POST worklog/list).
     *
     * @param array<string, mixed> $data
     *
     * @throws JiraApiException
     * @throws JiraApiInvalidResourceException
     * @throws JsonException                   when a response body is not JSON
     *
     * @return list<object>
     */
    protected function getResponseArray(string $url, array $data = []): array
    {
        $additionalParameter = [];
        if ([] !== $data) {
            $additionalParameter = [
                'headers' => [
                    'Content-Type' => 'application/json',
                ],
                'body' => json_encode($data, JSON_THROW_ON_ERROR),
            ];
        }

        try {
            $response = $this->getClient()->request('POST', $url, $additionalParameter);
        } catch (GuzzleException $guzzleException) {
            if (401 === $guzzleException->getCode()) {
                $this->throwUnauthorizedRedirect();
            } elseif (404 === $guzzleException->getCode()) {
                $message = self::MSG_RESOURCE_NOT_AVAILABLE . $url . ')';
                throw new JiraApiInvalidResourceException($message, 404, null, $guzzleException);
            } else {
                throw new JiraApiException(self::MSG_UNKNOWN_GUZZLE_EXCEPTION . $guzzleException->getMessage(), $guzzleException->getCode(), null, $guzzleException);
            }
        }

        $decoded = json_decode((string) $response->getBody(), false, 512, JSON_THROW_ON_ERROR);
        if (!is_array($decoded)) {
            // Read as "no rows", an error object would tell a caller that nothing exists.
            throw new JiraApiException('Unexpected non-list response from Jira API', 500);
        }

        return array_values(array_filter($decoded, is_object(...)));
    }

    /**
     * Stores access token and token secret to Database.
     *
     * @return array{oauth_token_secret:string,oauth_token:string}
     */
    protected function storeToken(
        #[SensitiveParameter] string $tokenSecret,
        #[SensitiveParameter] string $accessToken = 'token_request_unfinished',
        bool $avoidConnection = false,
    ): array {
        $repository = $this->managerRegistry->getRepository(UserTicketsystem::class);
        $userTicketSystem = $repository->findOneBy([
            'user' => $this->user,
            'ticketSystem' => $this->ticketSystem,
        ]);

        if (!$userTicketSystem instanceof UserTicketsystem) {
            $userTicketSystem = new UserTicketsystem();
            $userTicketSystem->setUser($this->user)
                ->setTicketSystem($this->ticketSystem);
            // getToken() reads through the user's collection; without this a first
            // connection would not see its own token within the same request
            // (the callback books the pending worklogs right after the exchange).
            $this->user->getUserTicketsystems()->add($userTicketSystem);
        }

        // Encrypt at rest (AES-256-GCM); reads decrypt in getToken()/getTokenSecret().
        $userTicketSystem->setTokenSecret($this->tokenEncryptionService->encryptToken($tokenSecret))
            ->setAccessToken($this->tokenEncryptionService->encryptToken($accessToken))
            ->setAvoidConnection($avoidConnection);

        $objectManager = $this->managerRegistry->getManager();
        $objectManager->persist($userTicketSystem);
        $objectManager->flush();

        // Return the plaintext the caller passed in, not the encrypted stored value,
        // so an immediate post-store request still uses a usable token.
        return [
            'oauth_token_secret' => $tokenSecret,
            'oauth_token' => $accessToken,
        ];
    }

    protected function getJiraBaseUrl(): string
    {
        return rtrim($this->ticketSystem->getUrl(), '/');
    }

    protected function getTokenSecret(): string
    {
        return $this->decryptStored($this->user->getTicketSystemAccessTokenSecret($this->ticketSystem) ?? '');
    }

    protected function getToken(): string
    {
        return $this->decryptStored($this->user->getTicketSystemAccessToken($this->ticketSystem) ?? '');
    }

    /**
     * Decrypts a stored OAuth token, transparently passing through legacy
     * unencrypted values written before encryption-at-rest was added.
     */
    protected function decryptStored(string $stored): string
    {
        if ('' === $stored) {
            return '';
        }

        try {
            return $this->tokenEncryptionService->decryptToken($stored);
        } catch (Exception) {
            return $stored;
        }
    }

    protected function getJiraApiUrl(): string
    {
        return $this->getJiraBaseUrl() . $this->jiraApiUrl;
    }

    protected function getOAuthRequestUrl(): string
    {
        return $this->getJiraBaseUrl() . $this->oAuthRequestUrl;
    }

    protected function getOAuthCallbackUrl(): string
    {
        return $this->oAuthCallbackUrl . '?tsid=' . $this->ticketSystem->getId();
    }

    protected function getOAuthAccessUrl(): string
    {
        return $this->getJiraBaseUrl() . $this->oAuthAccessUrl;
    }

    protected function getOAuthAuthUrl(#[SensitiveParameter] string $oAuthToken): string
    {
        return $this->getJiraBaseUrl() . $this->oAuthAuthUrl . '?oauth_token=' . $oAuthToken;
    }

    protected function getOAuthConsumerSecret(): string
    {
        return $this->ticketSystem->getOauthConsumerSecret() ?? '';
    }

    protected function getOAuthConsumerKey(): string
    {
        return $this->ticketSystem->getOauthConsumerKey() ?? '';
    }

    /**
     * Returns work log entry description for ticket system.
     */
    protected function getTicketSystemWorkLogComment(Entry $entry): string
    {
        $activity = $entry->getActivity() instanceof Activity
            ? $entry->getActivity()->getName()
            : 'no activity specified';

        $description = $entry->getDescription();
        if ('' === $description || '0' === $description) {
            $description = 'no description given';
        }

        return '#' . $entry->getId() . ': ' . $activity . ': ' . $description;
    }

    /**
     * Returns work log entry start date formatted for Jira API.
     * "2016-02-17T14:35:51.000+0100".
     */
    protected function getTicketSystemWorkLogStartDate(Entry $entry): string
    {
        $startDate = DateTime::createFromInterface($entry->getDay());
        $startDate->setTime(
            (int) $entry->getStart()->format('H'),
            (int) $entry->getStart()->format('i'),
        );

        return $startDate->format('Y-m-d\TH:i:s.000O');
    }

    /**
     * Checks if Jira interaction for user and ticket system should take place.
     */
    protected function checkUserTicketSystem(): bool
    {
        $repository = $this->managerRegistry->getRepository(UserTicketsystem::class);
        $result = $repository->findOneBy([
            'user' => $this->user,
            'ticketSystem' => $this->ticketSystem,
        ]);
        $userTicketSystem = $result instanceof UserTicketsystem ? $result : null;

        return $this->ticketSystem->getBookTime()
            && (!$userTicketSystem instanceof UserTicketsystem || !$userTicketSystem->getAvoidConnection());
    }

    /**
     * Throws the exception that tells the user to (re)connect Jira.
     *
     * The URL is TimeTracker's connect route, not a Jira authorize URL: the
     * connect route issues the request token and binds it to the session, and
     * the callback accepts no other. Nothing is fetched here, so the notice
     * does not depend on Jira answering a request-token call.
     *
     * @throws JiraApiUnauthorizedException
     */
    protected function throwUnauthorizedRedirect(?Throwable $throwable = null): never
    {
        $connectUrl = $this->router->generate(
            'jiraConnect',
            ['ticketSystem' => $this->ticketSystem->getId()],
            UrlGeneratorInterface::ABSOLUTE_URL,
        );

        throw new JiraApiUnauthorizedException('401 - Unauthorized. Please authorize: ' . $connectUrl, 401, $connectUrl, $throwable);
    }
}
