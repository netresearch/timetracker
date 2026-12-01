<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Service\Integration\Jira;

use App\Entity\Project;
use App\Entity\TicketSystem;
use App\Entity\User;
use App\Entity\UserTicketsystem;
use App\Exception\Integration\Jira\JiraApiException;
use App\Exception\Integration\Jira\JiraApiUnauthorizedException;
use App\Service\FrozenClock;
use App\Service\Integration\Jira\CloudOAuthStateCodec;
use App\Service\Integration\Jira\JiraCloudApiService;
use App\Service\Integration\Jira\JiraOAuthApiFactory;
use App\Service\Security\TokenEncryptionService;
use App\Service\SubticketSyncService;
use DateTimeImmutable;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\EntityRepository;
use Doctrine\Persistence\ManagerRegistry;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\ClientException;
use GuzzleHttp\Exception\RequestException;
use GuzzleHttp\Exception\ServerException;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use LogicException;
use PHPUnit\Framework\Attributes\AllowMockObjectsWithoutExpectations;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\Stub;
use PHPUnit\Framework\TestCase;
use ReflectionMethod;
use ReflectionProperty;
use Symfony\Component\Routing\RouterInterface;
use Tests\Traits\TokenEncryptionTestTrait;

use function is_string;
use function json_decode;
use function json_encode;
use function parse_str;
use function parse_url;
use function sprintf;
use function str_starts_with;

use const PHP_URL_QUERY;

/**
 * Unit tests for the Jira Cloud OAuth 2.0 (3LO) service.
 *
 * @internal
 */
#[CoversClass(JiraCloudApiService::class)]
#[AllowMockObjectsWithoutExpectations]
final class JiraCloudApiServiceTest extends TestCase
{
    use TokenEncryptionTestTrait;

    private const string CALLBACK_URL = 'https://tt.example.com/jiraoauthcallback';

    private User&Stub $user;
    private TicketSystem $ticketSystem;
    private ManagerRegistry&Stub $managerRegistry;
    private RouterInterface&Stub $router;
    private EntityManagerInterface&Stub $entityManager;
    private TokenEncryptionService $tokenEncryptionService;
    private FrozenClock $clock;

    private ?UserTicketsystem $userTicketSystem = null;

    private string $encryptedAccessToken = '';

    /** @var list<object> */
    private array $persisted = [];

    /** @var list<array{method: string, url: string, options: array<string, mixed>}> */
    private array $authRequests = [];

    /** @var list<array{method: string, url: string, options: array<string, mixed>}> */
    private array $restRequests = [];

    /** @var list<array<string, mixed>> */
    private array $clientConfigs = [];

    private string $authResponseBody = '';

    private ?RequestException $authException = null;

    private string $gatewayResponseBody = '[]';

    private ?RequestException $gatewayException = null;

    private string $restResponseBody = '{}';

    private ?RequestException $restException = null;

    /** @var list<string> sequential per-request REST bodies (pagination); falls back to restResponseBody when empty */
    private array $restResponsePages = [];

    protected function setUp(): void
    {
        $this->tokenEncryptionService = $this->createTokenEncryptionService();
        $this->clock = new FrozenClock('2026-07-02 12:00:00');

        $this->user = self::createStub(User::class);
        $this->user->method('getId')->willReturn(42);
        $this->user->method('getTicketSystemAccessToken')->willReturnCallback(fn (): string => $this->encryptedAccessToken);
        $this->user->method('getTicketSystemAccessTokenSecret')->willReturn('');

        $this->ticketSystem = new TicketSystem();
        $idProperty = new ReflectionProperty(TicketSystem::class, 'id');
        $idProperty->setValue($this->ticketSystem, 7);
        $this->ticketSystem->setName('Cloud Jira');
        $this->ticketSystem->setUrl('https://example.atlassian.net');
        $this->ticketSystem->setBookTime(true);
        $this->ticketSystem->setDeploymentType('CLOUD');
        $this->ticketSystem->setOauth2ClientId('client-id-1');
        $this->ticketSystem->setOauth2ClientSecret('client-secret-1');

        $repository = self::createStub(EntityRepository::class);
        $repository->method('findOneBy')->willReturnCallback(fn (): ?UserTicketsystem => $this->userTicketSystem);

        $this->entityManager = self::createStub(EntityManagerInterface::class);
        $this->entityManager->method('persist')->willReturnCallback(function (object $object): void {
            $this->persisted[] = $object;
        });

        $this->managerRegistry = self::createStub(ManagerRegistry::class);
        $this->managerRegistry->method('getRepository')->willReturn($repository);
        $this->managerRegistry->method('getManager')->willReturn($this->entityManager);

        $this->router = self::createStub(RouterInterface::class);
        $this->router->method('generate')->willReturn(self::CALLBACK_URL);
    }

    // ==================== authorize redirect ====================

    public function testMissingTokensThrowAuthorizeRedirectWithDecodableState(): void
    {
        $service = $this->createService();

        try {
            $this->invokeGetClient($service);
            self::fail('Expected JiraApiUnauthorizedException');
        } catch (JiraApiUnauthorizedException $exception) {
            $redirectUrl = $exception->getRedirectUrl();
            self::assertIsString($redirectUrl);
            self::assertStringStartsWith('https://auth.atlassian.com/authorize?', $redirectUrl);

            $query = [];
            parse_str((string) parse_url($redirectUrl, PHP_URL_QUERY), $query);

            self::assertSame('api.atlassian.com', $query['audience'] ?? null);
            self::assertSame('client-id-1', $query['client_id'] ?? null);
            self::assertSame('read:jira-work write:jira-work offline_access', $query['scope'] ?? null);
            self::assertSame(self::CALLBACK_URL, $query['redirect_uri'] ?? null, 'Cloud redirect_uri must be the bare registered callback (no tsid)');
            self::assertSame('code', $query['response_type'] ?? null);

            $state = $query['state'] ?? null;
            self::assertIsString($state);
            $codec = new CloudOAuthStateCodec($this->tokenEncryptionService, $this->clock);
            self::assertSame(['userId' => 42, 'ticketSystemId' => 7], $codec->decode($state));
        }
    }

    public function testMissingClientIdFailsWithConfigurationError(): void
    {
        $this->ticketSystem->setOauth2ClientId(null);
        $service = $this->createService();

        try {
            $this->invokeGetClient($service);
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertStringContainsString('no OAuth2 client id', $exception->getMessage());
            self::assertNotInstanceOf(JiraApiUnauthorizedException::class, $exception);
        }
    }

    // ==================== authenticated client ====================

    public function testClientUsesGatewayBaseUrlAndBearerToken(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');

        $service = $this->createService();
        $this->invokeGetClient($service);

        $config = $this->lastRestClientConfig();
        self::assertSame('https://api.atlassian.com/ex/jira/cloud-id-9/rest/api/2/', $config['base_uri'] ?? null);
        $headers = $config['headers'] ?? null;
        self::assertIsArray($headers);
        self::assertSame('Bearer access-1', $headers['Authorization'] ?? null);
    }

    public function testExpiredTokenIsRefreshedAndRotatedTokensAreStored(): void
    {
        $this->givenStoredTokens('stale-access', 'refresh-1', '-1 minute');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->authResponseBody = (string) json_encode([
            'access_token' => 'fresh-access',
            'refresh_token' => 'fresh-refresh',
            'expires_in' => 3600,
        ]);

        $service = $this->createService();
        $this->invokeGetClient($service);

        // The refresh request carried the rotating grant…
        self::assertCount(1, $this->authRequests);
        $payload = $this->authRequests[0]['options']['json'] ?? null;
        self::assertIsArray($payload);
        self::assertSame('refresh_token', $payload['grant_type'] ?? null);
        self::assertSame('refresh-1', $payload['refresh_token'] ?? null);

        // …and BOTH rotated tokens were stored encrypted, with the new expiry.
        $userTicketSystem = $this->userTicketSystem;
        self::assertInstanceOf(UserTicketsystem::class, $userTicketSystem);
        self::assertSame('fresh-access', $this->tokenEncryptionService->decryptToken($userTicketSystem->getAccessToken()));
        $refreshToken = $userTicketSystem->getRefreshToken();
        self::assertIsString($refreshToken);
        self::assertSame('fresh-refresh', $this->tokenEncryptionService->decryptToken($refreshToken));
        $expiresAt = $userTicketSystem->getTokenExpiresAt();
        self::assertInstanceOf(DateTimeImmutable::class, $expiresAt);
        self::assertSame(
            $this->clock->now()->modify('+3600 seconds')->getTimestamp(),
            $expiresAt->getTimestamp(),
        );

        // The fresh token authenticates the REST client.
        $config = $this->lastRestClientConfig();
        $headers = $config['headers'] ?? null;
        self::assertIsArray($headers);
        self::assertSame('Bearer fresh-access', $headers['Authorization'] ?? null);
    }

    public function testRejectedRefreshClearsTokensAndRestartsAuthorization(): void
    {
        $this->givenStoredTokens('stale-access', 'refresh-1', '-1 minute');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->authException = new ClientException(
            'invalid_grant',
            new Request('POST', '/oauth/token'),
            new Response(403),
        );

        $service = $this->createService();

        try {
            $this->invokeGetClient($service);
            self::fail('Expected JiraApiUnauthorizedException');
        } catch (JiraApiUnauthorizedException $exception) {
            self::assertStringContainsString('auth.atlassian.com/authorize', (string) $exception->getRedirectUrl());
        }

        $userTicketSystem = $this->userTicketSystem;
        self::assertInstanceOf(UserTicketsystem::class, $userTicketSystem);
        self::assertSame('', $userTicketSystem->getAccessToken());
        self::assertSame('', $userTicketSystem->getRefreshToken());
    }

    public function testTransientRefreshFailureKeepsTheGrant(): void
    {
        $this->givenStoredTokens('stale-access', 'refresh-1', '-1 minute');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->authException = new ServerException(
            'bad gateway',
            new Request('POST', '/oauth/token'),
            new Response(502),
        );

        $service = $this->createService();

        try {
            $this->invokeGetClient($service);
            self::fail('Expected JiraApiException');
        } catch (JiraApiUnauthorizedException $exception) {
            self::fail('A transient failure must not restart authorization');
        } catch (JiraApiException $exception) {
            self::assertSame(502, $exception->getCode());
        }

        // The rotating grant survives for the next sync attempt.
        $userTicketSystem = $this->userTicketSystem;
        self::assertInstanceOf(UserTicketsystem::class, $userTicketSystem);
        $refreshToken = $userTicketSystem->getRefreshToken();
        self::assertIsString($refreshToken);
        self::assertSame('refresh-1', $this->tokenEncryptionService->decryptToken($refreshToken));
    }

    // ==================== authorization-code exchange ====================

    public function testExchangeAuthorizationCodeStoresTokensAndResolvesCloudId(): void
    {
        $this->authResponseBody = (string) json_encode([
            'access_token' => 'access-1',
            'refresh_token' => 'refresh-1',
            'expires_in' => 3600,
        ]);
        $this->gatewayResponseBody = (string) json_encode([
            ['id' => 'other-cloud', 'url' => 'https://other.atlassian.net'],
            ['id' => 'cloud-id-9', 'url' => 'https://EXAMPLE.atlassian.net'],
        ]);

        $service = $this->createService();
        $service->exchangeAuthorizationCode('auth-code-1');

        // Token exchange used the authorization-code grant with the bare redirect URI.
        $payload = $this->authRequests[0]['options']['json'] ?? null;
        self::assertIsArray($payload);
        self::assertSame('authorization_code', $payload['grant_type'] ?? null);
        self::assertSame('auth-code-1', $payload['code'] ?? null);
        self::assertSame(self::CALLBACK_URL, $payload['redirect_uri'] ?? null);

        // Tokens stored encrypted…
        $userTicketSystem = $this->userTicketSystem ?? $this->findPersistedUserTicketSystem();
        self::assertInstanceOf(UserTicketsystem::class, $userTicketSystem);
        self::assertSame('access-1', $this->tokenEncryptionService->decryptToken($userTicketSystem->getAccessToken()));

        // …and the tenant was matched by host, case-insensitively.
        self::assertSame('cloud-id-9', $this->ticketSystem->getCloudId());
        self::assertContains($this->ticketSystem, $this->persisted);
    }

    public function testExchangeAuthorizationCodeFailsWhenNoSiteMatches(): void
    {
        $this->authResponseBody = (string) json_encode([
            'access_token' => 'access-1',
            'refresh_token' => 'refresh-1',
            'expires_in' => 3600,
        ]);
        $this->gatewayResponseBody = (string) json_encode([
            ['id' => 'other-cloud', 'url' => 'https://other.atlassian.net'],
        ]);

        $service = $this->createService();

        try {
            $service->exchangeAuthorizationCode('auth-code-1');
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertStringContainsString('None of the Atlassian sites', $exception->getMessage());
        }
    }

    public function testAccessibleResourcesWithMalformedEntriesAreSkippedUntilTheTenantMatches(): void
    {
        $this->gatewayResponseBody = (string) json_encode([
            'not-an-object',
            ['url' => 'https://example.atlassian.net'],
            ['id' => 'no-url'],
            ['id' => 5, 'url' => 'https://example.atlassian.net'],
            ['id' => 'cloud-ok', 'url' => 'https://example.atlassian.net/wiki'],
        ]);

        $this->exchangeAuthorizationCodeWithValidTokens();

        self::assertSame('cloud-ok', $this->ticketSystem->getCloudId());
    }

    /**
     * @return iterable<string, array{string}>
     */
    public static function unusableAccessibleResources(): iterable
    {
        yield 'JSON null' => ['null'];
        yield 'JSON scalar' => ['"nope"'];
        yield 'only malformed entries' => ['["x", {"id": "only-id"}, {"url": "https://example.atlassian.net"}]'];
    }

    #[DataProvider('unusableAccessibleResources')]
    public function testUnusableAccessibleResourcesFailWithNoMatchingSite(string $body): void
    {
        $this->gatewayResponseBody = $body;

        try {
            $this->exchangeAuthorizationCodeWithValidTokens();
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertSame(400, $exception->getCode());
            self::assertStringContainsString('None of the Atlassian sites you authorized matches "https://example.atlassian.net"', $exception->getMessage());
        }

        self::assertNull($this->ticketSystem->getCloudId());
    }

    public function testInvalidAccessibleResourcesJsonIsReportedAsBadGateway(): void
    {
        $this->gatewayResponseBody = '{not json';

        try {
            $this->exchangeAuthorizationCodeWithValidTokens();
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertSame(502, $exception->getCode());
            self::assertStringContainsString('Atlassian accessible-resources returned invalid JSON.', $exception->getMessage());
        }
    }

    public function testFailingAccessibleResourcesRequestIsReported(): void
    {
        $this->gatewayException = new ServerException('gateway down', new Request('GET', '/oauth/token/accessible-resources'), new Response(503));

        try {
            $this->exchangeAuthorizationCodeWithValidTokens();
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertSame(503, $exception->getCode());
            self::assertStringContainsString('Could not list accessible Atlassian sites: gateway down', $exception->getMessage());
        }
    }

    private function exchangeAuthorizationCodeWithValidTokens(): void
    {
        $this->authResponseBody = (string) json_encode([
            'access_token' => 'access-1',
            'refresh_token' => 'refresh-1',
            'expires_in' => 3600,
        ]);

        $this->createService()->exchangeAuthorizationCode('auth-code-1');
    }

    public function testMalformedTokenResponseIsRejected(): void
    {
        $this->authResponseBody = (string) json_encode(['access_token' => 'only-this']);

        $service = $this->createService();

        try {
            $service->exchangeAuthorizationCode('auth-code-1');
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertStringContainsString('unexpected response', $exception->getMessage());
        }
    }

    // ==================== REST specifics ====================

    #[DataProvider('cloudEpics')]
    public function testGetSubticketsSearchesByParentAndIncludesNestedKeys(string $issue): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restResponseBody = $issue;
        $this->restResponsePages = [
            '{"issues":[{"key":"ABC-3","fields":{"subtasks":[{"key":"ABC-4"}]}}],"isLast":false,"nextPageToken":"cursor/+1"}',
            '{"issues":[{"key":"ABC-5","fields":{"subtasks":[{"key":"ABC-6"}]}}]}',
        ];

        self::assertSame(['ABC-2', 'ABC-3', 'ABC-4', 'ABC-5', 'ABC-6'], $this->createService()->getSubtickets('ABC-1'));
        self::assertSame(['GET', 'POST', 'POST'], array_column($this->restRequests, 'method'));
        self::assertSame(['issue/ABC-1?fields=issuetype,subtasks', 'search/jql', 'search/jql'], array_column($this->restRequests, 'url'));
        $body = $this->restRequests[1]['options']['body'] ?? null;
        self::assertIsString($body);
        self::assertJsonStringEqualsJsonString('{"jql":"parent = ABC-1","fields":["key","subtasks"],"maxResults":100}', $body);
        $body = $this->restRequests[2]['options']['body'] ?? null;
        self::assertIsString($body);
        self::assertJsonStringEqualsJsonString('{"jql":"parent = ABC-1","fields":["key","subtasks"],"maxResults":100,"nextPageToken":"cursor/+1"}', $body);
    }

    /** @return iterable<string, array{string}> */
    public static function cloudEpics(): iterable
    {
        yield 'named epic' => ['{"key":"ABC-1","fields":{"issuetype":{"name":"Epic"},"subtasks":[{"key":"ABC-2"}]}}'];
        yield 'renamed level-one type' => ['{"key":"ABC-1","fields":{"issuetype":{"name":"Feature","hierarchyLevel":1},"subtasks":[{"key":"ABC-2"}]}}'];
    }

    public function testMissingCloudIssueHasNoSubtickets(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restException = new ClientException('Not found', new Request('GET', 'issue/ABC-1'), new Response(404));

        self::assertSame([], $this->createService()->getSubtickets('ABC-1'));
        self::assertSame(['GET'], array_column($this->restRequests, 'method'));
    }

    public function testLevelZeroIssueOnlyReturnsDirectSubtasks(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restResponseBody = '{"key":"ABC-1","fields":{"issuetype":{"name":"Epic","hierarchyLevel":0},"subtasks":[{"key":"ABC-2"}]}}';

        self::assertSame(['ABC-2'], $this->createService()->getSubtickets('ABC-1'));
        self::assertSame(['GET'], array_column($this->restRequests, 'method'));
    }

    public function testExplicitNullFinalCursorEndsEpicSearch(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restResponseBody = '{"key":"ABC-1","fields":{"issuetype":{"name":"Epic"},"subtasks":[]}}';
        $this->restResponsePages = ['{"issues":[],"nextPageToken":null,"isLast":true}'];

        self::assertSame([], $this->createService()->getSubtickets('ABC-1'));
        self::assertCount(2, $this->restRequests);
    }

    #[DataProvider('incompleteEpicPages')]
    public function testIncompleteEpicSearchThrowsInsteadOfReturningPartialKeys(string $badPage): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restResponseBody = '{"key":"ABC-1","fields":{"issuetype":{"name":"Epic"},"subtasks":[]}}';
        $this->restResponsePages = [
            '{"issues":[{"key":"ABC-2","fields":{"subtasks":[]}}],"nextPageToken":"p2"}',
            $badPage,
        ];

        $previousSync = $this->clock->now()->modify('-1 day');
        $project = new Project()->setTicketSystem($this->ticketSystem)->setProjectLead($this->user)
            ->setJiraTicket('ABC-1')->setSubtickets('ABC-99')->setSubticketsSyncedAt($previousSync);
        $factory = self::createStub(JiraOAuthApiFactory::class);
        $factory->method('create')->willReturn($this->createService());
        $sync = new SubticketSyncService($this->managerRegistry, $factory, $this->clock);

        try {
            $sync->syncProjectSubtickets($project);
            self::fail('An incomplete search must abort the project sync.');
        } catch (JiraApiException) {
            self::assertCount(3, $this->restRequests);
            self::assertSame('ABC-99', $project->getSubtickets());
            self::assertSame($previousSync, $project->getSubticketsSyncedAt());
            self::assertNotContains($project, $this->persisted);
        }
    }

    /** @return iterable<string, array{string}> */
    public static function incompleteEpicPages(): iterable
    {
        yield 'non-final without cursor' => ['{"issues":[],"isLast":false}'];
        yield 'empty cursor' => ['{"issues":[],"nextPageToken":""}'];
        yield 'wrong cursor type' => ['{"issues":[],"nextPageToken":42}'];
        yield 'repeated cursor' => ['{"issues":[],"nextPageToken":"p2"}'];
        yield 'conflicting end markers' => ['{"issues":[],"isLast":true,"nextPageToken":"p3"}'];
        yield 'missing issues' => ['{"isLast":true}'];
        yield 'null final flag without cursor' => ['{"issues":[],"isLast":null}'];
        yield 'null final flag with cursor' => ['{"issues":[],"isLast":null,"nextPageToken":"p3"}'];
        yield 'wrong final flag type' => ['{"issues":[],"isLast":"false","nextPageToken":"p3"}'];
        yield 'missing nested key' => ['{"issues":[{"key":"ABC-3","fields":{"subtasks":[{}]}}],"isLast":true}'];
        yield 'search warning' => ['{"issues":[],"isLast":true,"warnings":[{"message":"Results truncated"}]}'];
    }

    public function testEpicSearchAbortsAtPageLimit(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        $this->restResponseBody = '{"key":"ABC-1","fields":{"issuetype":{"name":"Epic"},"subtasks":[]}}';
        foreach (range(1, 100) as $page) {
            $this->restResponsePages[] = sprintf('{"issues":[],"nextPageToken":"p%d"}', $page);
        }

        $this->expectException(JiraApiException::class);
        $this->expectExceptionMessageIsOrContains('page limit');
        $this->createService()->getSubtickets('ABC-1');
    }

    public function testSearchTicketUsesCloudJqlEndpoint(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');

        $service = $this->createService();
        $service->searchTicket('project = ABC', ['key'], 5);

        self::assertCount(1, $this->restRequests);
        self::assertSame('POST', $this->restRequests[0]['method']);
        self::assertSame('search/jql', $this->restRequests[0]['url']);
        $body = $this->restRequests[0]['options']['body'] ?? null;
        self::assertIsString($body);
        $decoded = json_decode($body, true);
        self::assertIsArray($decoded);
        self::assertArrayNotHasKey('startAt', $decoded);
        self::assertSame('project = ABC', $decoded['jql'] ?? null);
        self::assertSame(5, $decoded['maxResults'] ?? null);
    }

    public function testSearchTicketRejectsUnsupportedOffset(): void
    {
        $service = $this->createService();

        $this->expectException(JiraApiException::class);
        $this->expectExceptionMessageIsOrContains('startAt');
        $service->searchTicket('project = ABC', ['key'], 5, 5);
    }

    public function testSearchIssueKeysWithWorklogsPaginatesAcrossPages(): void
    {
        $this->givenStoredTokens('access-1', 'refresh-1', '+1 hour');
        $this->ticketSystem->setCloudId('cloud-id-9');
        // Cloud `search/jql` is cursor-based: pages carry nextPageToken/isLast,
        // never startAt/total. The last page sets isLast and omits the token.
        $this->restResponsePages = [
            (string) json_encode(['issues' => [['key' => 'K1'], ['key' => 'K2']], 'nextPageToken' => 'p2', 'isLast' => false]),
            (string) json_encode(['issues' => [['key' => 'K3'], ['key' => 'K4']], 'nextPageToken' => 'p3', 'isLast' => false]),
            (string) json_encode(['issues' => [['key' => 'K5']], 'isLast' => true]),
        ];

        $service = $this->createService();
        $result = $service->searchIssueKeysWithWorklogs('worklogDate >= "2026-06-01"', 2);

        self::assertSame(['K1', 'K2', 'K3', 'K4', 'K5'], $result->keys);
        self::assertFalse($result->truncated, 'a fully-paginated search is not truncated');
        self::assertCount(3, $this->restRequests);

        $tokens = [];
        foreach ($this->restRequests as $request) {
            self::assertSame('search/jql', $request['url']);
            $body = $request['options']['body'] ?? null;
            self::assertIsString($body);
            $decoded = json_decode($body, true);
            self::assertIsArray($decoded);
            $tokens[] = $decoded['nextPageToken'] ?? null;
        }

        self::assertSame([null, 'p2', 'p3'], $tokens, 'each page threads the previous nextPageToken');
    }

    public function testOAuth1CallbackIsRejected(): void
    {
        $service = $this->createService();

        try {
            $service->fetchOAuthAccessToken('token', 'verifier');
            self::fail('Expected JiraApiException');
        } catch (JiraApiException $exception) {
            self::assertStringContainsString('OAuth 1.0a', $exception->getMessage());
        }
    }

    public function testCallbackUrlCarriesNoTicketSystemParameter(): void
    {
        $service = $this->createService();

        $reflectionMethod = new ReflectionMethod($service, 'getOAuthCallbackUrl');

        self::assertSame(self::CALLBACK_URL, $reflectionMethod->invoke($service));
    }

    // ==================== harness ====================

    private function givenStoredTokens(string $accessToken, string $refreshToken, string $expiresIn): void
    {
        $userTicketSystem = new UserTicketsystem();
        $userTicketSystem->setTicketSystem($this->ticketSystem)
            ->setAccessToken($this->tokenEncryptionService->encryptToken($accessToken))
            ->setTokenSecret('')
            ->setRefreshToken($this->tokenEncryptionService->encryptToken($refreshToken))
            ->setTokenExpiresAt($this->clock->now()->modify($expiresIn));

        $this->userTicketSystem = $userTicketSystem;
        $this->encryptedAccessToken = $this->tokenEncryptionService->encryptToken($accessToken);
    }

    private function findPersistedUserTicketSystem(): ?UserTicketsystem
    {
        foreach ($this->persisted as $object) {
            if ($object instanceof UserTicketsystem) {
                return $object;
            }
        }

        return null;
    }

    /**
     * @return array<string, mixed>
     */
    private function lastRestClientConfig(): array
    {
        foreach (array_reverse($this->clientConfigs) as $config) {
            $base = $config['base_uri'] ?? '';
            if (is_string($base) && str_starts_with($base, 'https://api.atlassian.com/ex/')) {
                return $config;
            }
        }

        self::fail('No REST client was created');
    }

    private function invokeGetClient(JiraCloudApiService $service): Client
    {
        $reflectionMethod = new ReflectionMethod($service, 'getClient');
        $client = $reflectionMethod->invoke($service);
        self::assertInstanceOf(Client::class, $client);

        return $client;
    }

    private function createService(): JiraCloudApiService
    {
        $test = $this;

        return new class($this->user, $this->ticketSystem, $this->managerRegistry, $this->router, $this->tokenEncryptionService, $this->clock, $test) extends JiraCloudApiService {
            public function __construct(
                User $user,
                TicketSystem $ticketSystem,
                ManagerRegistry $managerRegistry,
                RouterInterface $router,
                TokenEncryptionService $tokenEncryptionService,
                FrozenClock $clock,
                private readonly JiraCloudApiServiceTest $test,
            ) {
                parent::__construct($user, $ticketSystem, $managerRegistry, $router, $tokenEncryptionService, $clock);
            }

            protected function createHttpClient(array $config): Client
            {
                return $this->test->routeClient($config);
            }
        };
    }

    /**
     * Test seam target: records every client the service creates and returns
     * a per-endpoint stub (auth.atlassian.com token endpoint, bare gateway
     * for accessible-resources, tenant REST base).
     *
     * @param array<string, mixed> $config
     */
    public function routeClient(array $config): Client
    {
        $this->clientConfigs[] = $config;
        $base = $config['base_uri'] ?? '';
        self::assertIsString($base);

        if (str_starts_with($base, 'https://auth.atlassian.com')) {
            return $this->stubClient($this->authRequests, fn (): string => $this->authResponseBody, $this->authException);
        }

        if ('https://api.atlassian.com' === $base) {
            return $this->stubClient($this->restRequests, fn (): string => $this->gatewayResponseBody, $this->gatewayException);
        }

        if (str_starts_with($base, 'https://api.atlassian.com/ex/')) {
            return $this->stubClient(
                $this->restRequests,
                fn (string $url): string => 'search/jql' === $url && [] !== $this->restResponsePages ? (string) array_shift($this->restResponsePages) : $this->restResponseBody,
                $this->restException,
            );
        }

        throw new LogicException('Unrouted client base_uri: ' . $base);
    }

    /**
     * @param list<array{method: string, url: string, options: array<string, mixed>}> $log
     * @param callable(string): string                                                $body
     */
    private function stubClient(array &$log, callable $body, ?RequestException $throw): Client
    {
        $client = self::createStub(Client::class);
        $client->method('request')->willReturnCallback(
            static function (string $method, string $url, array $options = []) use (&$log, $body, $throw): Response {
                $log[] = ['method' => $method, 'url' => $url, 'options' => $options];
                if ($throw instanceof RequestException) {
                    throw $throw;
                }

                return new Response(200, ['Content-Type' => 'application/json'], $body($url));
            },
        );

        return $client;
    }
}
