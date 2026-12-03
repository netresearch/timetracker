<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\Request;

/**
 * APP_THEME_STYLESHEET_URL adds an instance stylesheet after the app's CSS.
 *
 * @internal
 *
 * @coversNothing
 */
final class ThemeStylesheetTest extends WebTestCase
{
    public function testLoginPageLinksTheConfiguredStylesheet(): void
    {
        $content = $this->renderLoginWith('/branding/theme.css');

        self::assertStringContainsString('<link rel="stylesheet" href="/branding/theme.css">', $content);
    }

    public function testLoginPageHasNoThemeStylesheetByDefault(): void
    {
        $content = $this->renderLoginWith(null);

        self::assertStringNotContainsString('/branding/theme.css', $content);
        self::assertSame(0, substr_count($content, '<link rel="stylesheet" href=""'));
    }

    private function renderLoginWith(?string $url): string
    {
        $previousServer = $_SERVER['APP_THEME_STYLESHEET_URL'] ?? null;
        $previousEnv = $_ENV['APP_THEME_STYLESHEET_URL'] ?? null;
        if (null === $url) {
            unset($_SERVER['APP_THEME_STYLESHEET_URL'], $_ENV['APP_THEME_STYLESHEET_URL']);
        } else {
            $_SERVER['APP_THEME_STYLESHEET_URL'] = $url;
            $_ENV['APP_THEME_STYLESHEET_URL'] = $url;
        }

        try {
            $client = self::createClient();
            $client->request(Request::METHOD_GET, '/login');
            self::assertResponseIsSuccessful();

            return (string) $client->getResponse()->getContent();
        } finally {
            if (null === $previousServer) {
                unset($_SERVER['APP_THEME_STYLESHEET_URL']);
            } else {
                $_SERVER['APP_THEME_STYLESHEET_URL'] = $previousServer;
            }
            if (null === $previousEnv) {
                unset($_ENV['APP_THEME_STYLESHEET_URL']);
            } else {
                $_ENV['APP_THEME_STYLESHEET_URL'] = $previousEnv;
            }
        }
    }
}
