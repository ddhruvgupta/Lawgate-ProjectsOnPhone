using FluentAssertions;
using LegalDocSystem.IntegrationTests.Infrastructure;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace LegalDocSystem.IntegrationTests;

/// <summary>
/// The limits are off in tests, so this checks which policy each endpoint ends up with.
/// The last attribute in an endpoint's metadata wins.
/// </summary>
[Collection("Integration")]
public class RateLimitPolicyTests
{
    private readonly TestWebAppFactory _factory;

    public RateLimitPolicyTests(TestWebAppFactory factory) => _factory = factory;

    [Theory]
    [InlineData("api/Auth/login", "auth")]
    [InlineData("api/Auth/forgot-password", "auth")]
    [InlineData("api/Auth/refresh", "global")]
    [InlineData("api/Projects", "global")]
    public void Endpoint_UsesPolicy(string route, string policy)
    {
        var endpoints = _factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .Where(e => string.Equals(e.RoutePattern.RawText, route, StringComparison.OrdinalIgnoreCase))
            .ToList();

        endpoints.Should().NotBeEmpty();
        endpoints.Should().OnlyContain(e => e.Metadata.GetMetadata<EnableRateLimitingAttribute>()!.PolicyName == policy);
    }
}
