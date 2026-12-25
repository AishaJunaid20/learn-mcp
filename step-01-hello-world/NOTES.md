
## Reflection

### What I learned
I learned how to build and deploy a remote MCP server using TypeScript and Cloudflare Workers. I understood how MCP servers expose tools to AI applications and how clients communicate with them through the Streamable HTTP transport.

I created two MCP tools:
- `greet`: Accepts a person's name and returns a greeting.
- `get_time`: Returns the current time for a specified timezone.

I also learned how to use Zod for input validation, run TypeScript checks, write and execute automated tests, test MCP tools using MCP Inspector, and deploy my server to Cloudflare Workers.

Finally, I learned how to connect my custom MCP server to Claude.

### What was hard and how I got past it
One of the biggest challenges was setting up the project correctly and resolving dependency and TypeScript errors. My initial automated test also failed because it was still testing the old Hello World endpoint instead of the new MCP endpoint.

Another challenge was deploying to the correct Cloudflare account because the `cf` CLI and Wrangler were authenticated with different accounts. I identified the issue, authenticated the correct account, and successfully deployed my Worker under my own Cloudflare subdomain.

I solved these problems step by step by reading error messages, debugging, testing, and understanding the changes rather than simply copying commands.

### What I will learn next on my own
I want to explore MCP architecture in more depth, understand how to build more advanced MCP tools, learn about authentication and secure API integrations, and connect MCP servers with different AI applications. I also want to improve my TypeScript and Cloudflare development skills.
