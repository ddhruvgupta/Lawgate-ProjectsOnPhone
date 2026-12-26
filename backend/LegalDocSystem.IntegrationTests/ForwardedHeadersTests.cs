using System.Net;
using FluentAssertions;
using LegalDocSystem.IntegrationTests.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Xunit;

namespace LegalDocSystem.IntegrationTests;

/// <summary>
/// The rate limiter keys on RemoteIpAddress, so a caller must not be able to choose it.
/// </summary>
[Collection("Integration")]
public class ForwardedHeadersTests
{
    private readonly TestWebAppFactory _factory;

    public ForwardedHeadersTests(TestWebAppFactory factory) => _factory = factory;

    private const string Peer = "10.0.0.5";
    private const string Faked = "1.1.1.1";
    private const string AppendedByFrontEnd = "203.0.113.7";

    [Theory]
    [InlineData("", "false", Peer)]                        // not App Service: header ignored
    [InlineData("lawgate", "false", AppendedByFrontEnd)]
    [InlineData("lawgate", "true", AppendedByFrontEnd)]    // framework switch on too: still one pass
    public async Task ClientIp_CannotBeFakedByCaller(string siteName, string frameworkSwitch, string expected)
    {
        using var factory = _factory.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("WEBSITE_SITE_NAME", siteName);
            builder.UseSetting("FORWARDEDHEADERS_ENABLED", frameworkSwitch);
        });

        var context = await factory.Server.SendAsync(c =>
        {
            c.Request.Path = "/health";
            c.Connection.RemoteIpAddress = IPAddress.Parse(Peer);
            c.Request.Headers["X-Forwarded-For"] = $"{Faked}, {AppendedByFrontEnd}";
        });

        context.Response.StatusCode.Should().Be(200);
        context.Connection.RemoteIpAddress!.ToString().Should().Be(expected);
    }
}
