<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\EventSubscriber;

use App\EventSubscriber\LegacyPasskeyNoticeLoginSubscriber;
use App\Service\Security\LegacyPasskeyNotice;
use App\Service\Security\PasskeyRpIds;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Session\Session;
use Symfony\Component\HttpFoundation\Session\Storage\MockArraySessionStorage;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Security\Http\Authenticator\AuthenticatorInterface;
use Symfony\Component\Security\Http\Authenticator\Passport\Badge\UserBadge;
use Symfony\Component\Security\Http\Authenticator\Passport\SelfValidatingPassport;
use Symfony\Component\Security\Http\Event\LoginSuccessEvent;
use Tests\Service\TestClock;
use Webauthn\Bundle\Security\Authentication\Token\WebauthnToken;

/**
 * @internal
 */
#[CoversClass(LegacyPasskeyNoticeLoginSubscriber::class)]
final class LegacyPasskeyNoticeLoginSubscriberTest extends TestCase
{
    private const string LEGACY = 'tt.example.com';

    public function testAPasswordSignInClearsTheNotice(): void
    {
        [$notice, $session] = $this->sessionWithNotice();

        $this->subscriber($notice)->onLoginSuccess($this->event($session, new UsernamePasswordToken(new InMemoryUser('alice', null), 'main')));

        self::assertNull($notice->current($session));
    }

    public function testAPasskeySignInLeavesTheNoticeToItsHandler(): void
    {
        [$notice, $session] = $this->sessionWithNotice();

        $this->subscriber($notice)->onLoginSuccess($this->event($session, self::createStub(WebauthnToken::class)));

        self::assertSame(['rpId' => self::LEGACY, 'deadline' => null], $notice->current($session));
    }

    /**
     * @return array{LegacyPasskeyNotice, Session}
     */
    private function sessionWithNotice(): array
    {
        $notice = new LegacyPasskeyNotice(new PasskeyRpIds('tt.example.org', self::LEGACY, '', new TestClock()));
        $session = new Session(new MockArraySessionStorage());
        $notice->signedInWith($session, self::LEGACY);
        self::assertNotNull($notice->current($session));

        return [$notice, $session];
    }

    private function subscriber(LegacyPasskeyNotice $notice): LegacyPasskeyNoticeLoginSubscriber
    {
        return new LegacyPasskeyNoticeLoginSubscriber($notice);
    }

    private function event(Session $session, TokenInterface $token): LoginSuccessEvent
    {
        $request = new Request();
        $request->setSession($session);

        return new LoginSuccessEvent(
            self::createStub(AuthenticatorInterface::class),
            new SelfValidatingPassport(new UserBadge('alice')),
            $token,
            $request,
            null,
            'main',
        );
    }
}
