/**
 * Unit tests for Markdown table to ADF conversion
 * Tests that markdown tables are correctly converted to Jira ADF table nodes
 */

import { JiraTicket } from '../../utils/jira/jira-ticket';

describe('Markdown Table to ADF Conversion', () => {
    describe('parseMarkdownTableToADF', () => {
        test('should parse a basic 3-column table', () => {
            const lines = [
                '| Name | Age | City |',
                '|------|-----|------|',
                '| Alice | 30 | NYC |',
                '| Bob | 25 | LA |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);

            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(4);
            expect(result!.node.type).toBe('table');
            expect(result!.node.attrs).toEqual({ isNumberColumnEnabled: false, layout: 'default' });

            const rows = result!.node.content!;
            expect(rows).toHaveLength(3);

            expect(rows[0].type).toBe('tableRow');
            expect(rows[0].content).toHaveLength(3);
            expect(rows[0].content![0].type).toBe('tableHeader');
            expect(rows[0].content![0].content![0].content![0].text).toBe('Name');
            expect(rows[0].content![1].content![0].content![0].text).toBe('Age');
            expect(rows[0].content![2].content![0].content![0].text).toBe('City');

            expect(rows[1].content![0].type).toBe('tableCell');
            expect(rows[1].content![0].content![0].content![0].text).toBe('Alice');
            expect(rows[2].content![0].content![0].content![0].text).toBe('Bob');
        });

        test('should parse a table without leading/trailing pipes', () => {
            const lines = [
                'Name | Age',
                '--- | ---',
                'Alice | 30'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);

            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(3);

            const rows = result!.node.content!;
            expect(rows).toHaveLength(2);
            expect(rows[0].content![0].content![0].content![0].text).toBe('Name');
        });

        test('should handle alignment markers in separator', () => {
            const lines = [
                '| Left | Center | Right |',
                '|:-----|:------:|------:|',
                '| a | b | c |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(3);
        });

        test('should handle inline formatting in cells', () => {
            const lines = [
                '| Feature | Status |',
                '|---------|--------|',
                '| **Bold** | `code` |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();

            const dataRow = result!.node.content![1];
            const boldCell = dataRow.content![0].content![0].content![0];
            expect(boldCell.text).toBe('Bold');
            expect(boldCell.marks).toEqual([{ type: 'strong' }]);

            const codeCell = dataRow.content![1].content![0].content![0];
            expect(codeCell.text).toBe('code');
            expect(codeCell.marks).toEqual([{ type: 'code' }]);
        });

        test('should pad data rows with fewer columns than header', () => {
            const lines = [
                '| A | B | C |',
                '|---|---|---|',
                '| 1 |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();

            const dataRow = result!.node.content![1];
            expect(dataRow.content).toHaveLength(3);
        });

        test('should truncate data rows with more columns than header', () => {
            const lines = [
                '| A | B |',
                '|---|---|',
                '| 1 | 2 | 3 | 4 |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();

            const dataRow = result!.node.content![1];
            expect(dataRow.content).toHaveLength(2);
        });

        test('should return null for non-table content', () => {
            const lines = ['Just a regular line', 'Another line'];
            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).toBeNull();
        });

        test('should return null when separator line is missing', () => {
            const lines = [
                '| A | B |',
                '| 1 | 2 |'
            ];
            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).toBeNull();
        });

        test('should return null for insufficient lines', () => {
            const lines = ['| A | B |'];
            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).toBeNull();
        });

        test('should not match a horizontal rule after a line containing a pipe', () => {
            const lines = [
                'Status: pass | fail',
                '---',
                'Some other content'
            ];
            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).toBeNull();
        });

        test('should stop consuming at an empty line', () => {
            const lines = [
                '| A | B |',
                '|---|---|',
                '| 1 | 2 |',
                '',
                'Not part of table'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(3);
            expect(result!.node.content).toHaveLength(2);
        });

        test('should handle header-only table with no data rows', () => {
            const lines = [
                '| A | B |',
                '|---|---|'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 0);
            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(2);
            expect(result!.node.content).toHaveLength(1);
        });

        test('should detect table at a non-zero startIndex', () => {
            const lines = [
                'Some text before',
                '| Col1 | Col2 |',
                '|------|------|',
                '| A    | B    |'
            ];

            const result = JiraTicket.parseMarkdownTableToADF(lines, 1);
            expect(result).not.toBeNull();
            expect(result!.linesConsumed).toBe(3);
        });
    });

    describe('commentToADF table integration', () => {
        test('should convert a table embedded in comment text', () => {
            const text = `Here is a summary:

| Service | Port |
|---------|------|
| Express | 3000 |
| FastMCP | 4000 |

End of comment.`;

            const adf = JiraTicket.commentToADF(text);

            expect(adf.type).toBe('doc');
            expect(adf.version).toBe(1);

            const tableNode = adf.content.find(n => n.type === 'table');
            expect(tableNode).toBeDefined();
            expect(tableNode!.content).toHaveLength(3);

            const paragraphs = adf.content.filter(n => n.type === 'paragraph');
            expect(paragraphs.length).toBeGreaterThanOrEqual(2);
        });

        test('should preserve non-table content when no tables are present', () => {
            const text = 'Just **bold** and `code`.';
            const adf = JiraTicket.commentToADF(text);

            expect(adf.content).toHaveLength(1);
            expect(adf.content[0].type).toBe('paragraph');
            expect(adf.content.find(n => n.type === 'table')).toBeUndefined();
        });

        test('should render markdown headings and lists in comments', () => {
            const text = `## Title

- First item
- Second item`;
            const adf = JiraTicket.commentToADF(text);

            expect(adf.content[0].type).toBe('heading');
            expect(adf.content[0].attrs).toEqual({ level: 2 });
            expect(adf.content[1].type).toBe('bulletList');
            expect(adf.content[1].content).toHaveLength(2);
        });
    });

    describe('toADF (description) table integration', () => {
        test('should convert a table in a ticket description', () => {
            const ticket = new JiraTicket({
                title: 'Test',
                description: `Overview of services:

| Service | Port | Purpose |
|---------|------|---------|
| Express | 3000 | HTTP    |
| MCP     | 4000 | Tools   |

More details below.`
            });

            const adf = ticket.toADF();
            const tableNode = adf.content.find(n => n.type === 'table');
            expect(tableNode).toBeDefined();
            expect(tableNode!.content).toHaveLength(3);

            const headerRow = tableNode!.content![0];
            expect(headerRow.content![0].type).toBe('tableHeader');
        });

        test('should not affect descriptions without tables', () => {
            const ticket = new JiraTicket({
                title: 'Test',
                description: 'Simple description with **bold** text.'
            });

            const adf = ticket.toADF();
            expect(adf.content.find(n => n.type === 'table')).toBeUndefined();
        });
    });

    describe('testStrategyToADF table integration', () => {
        test('should convert a table in a test strategy', () => {
            const markdown = `**Test Scenario 1: Verify table rendering**

| Input | Expected |
|-------|----------|
| Markdown table | ADF table |

- Verify table renders correctly`;

            const adf = JiraTicket.testStrategyToADF(markdown);
            const tableNode = adf.content.find(n => n.type === 'table');
            expect(tableNode).toBeDefined();
        });

        test('should not break test strategy without tables', () => {
            const markdown = `**Test Scenario 1: Basic check**

- Step 1
- Step 2`;

            const adf = JiraTicket.testStrategyToADF(markdown);
            expect(adf.content.find(n => n.type === 'table')).toBeUndefined();
            expect(adf.content.find(n => n.type === 'taskList')).toBeDefined();
        });
    });
});
