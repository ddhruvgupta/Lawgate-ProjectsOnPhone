using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LegalDocSystem.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class NormalizeEmails : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Where two rows differ only by case, one gets the lowercase email (the already
            // lowercase one, else the oldest) and the other is left as it was, so this can't fail.
            foreach (var table in new[] { "Companies", "Users" })
            {
                migrationBuilder.Sql($"""
                    UPDATE "{table}" t SET "Email" = lower(t."Email")
                    WHERE t."Email" <> lower(t."Email") AND NOT EXISTS (
                        SELECT 1 FROM "{table}" o
                        WHERE o."Id" <> t."Id" AND lower(o."Email") = lower(t."Email")
                          AND (o."Email" = lower(o."Email") OR o."Id" < t."Id"));
                    """);
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The original spelling isn't kept.
        }
    }
}
