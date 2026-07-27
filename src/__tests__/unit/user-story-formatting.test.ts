import { JiraTicket } from '../../utils/jira/jira-ticket';

/**
 * Unit tests for user story extraction and title formatting from fenced code blocks
 */
describe('User Story Extraction and Title Formatting', () => {
    const fence = (title: string | null, bodyLines: string[]): string => {
        const head = '```user-story' + (title ? ' ' + title : '');
        return [head, ...bodyLines, '```'].join('\n');
    };

    test('extracts explicit title from user-story fence label', () => {
        const description = fence('Payment method selection on checkout', [
            'As a shopper, I want to select a saved card, so that I can check out quickly.',
        ]);

        const ticket = new JiraTicket({ title: 't', description });
        const adf = ticket.toADF();

        expect(adf.content).toBeDefined();
        expect(adf.content.length).toBe(2);

        const titleNode = adf.content[0];
        expect(titleNode.type).toBe('paragraph');
        expect(titleNode.content?.[0]?.text).toBe('User Story');
        expect(titleNode.content?.[0]?.marks?.[0]?.type).toBe('strong');

        const bulletListNode = adf.content[1];
        expect(bulletListNode.type).toBe('bulletList');
        
        const listItems = bulletListNode.content;
        expect(listItems).toBeDefined();
        expect(listItems!.length).toBe(3); // As a, I want, so that
        
        const firstItem = listItems![0];
        expect(firstItem.type).toBe('listItem');
        const firstParagraph = firstItem.content![0];
        expect(firstParagraph.content![0].text).toBe('As a');
        expect(firstParagraph.content![0].marks?.[0]?.type).toBe('strong');
        expect(firstParagraph.content![1].text).toContain('shopper');
    });

    test('derives title from I want clause when no fence title is given', () => {
        const description = fence(null, [
            'As a developer, I want to generate titles automatically, so that I save time.',
        ]);

        const ticket = new JiraTicket({ title: 't', description });
        const adf = ticket.toADF();

        const titleNode = adf.content?.[0];
        expect(titleNode.type).toBe('paragraph');
        expect(titleNode.content?.[0]?.text).toBe('User Story');
        expect(titleNode.content?.[0]?.marks?.[0]?.type).toBe('strong');
        
        const bulletListNode = adf.content?.[1];
        expect(bulletListNode?.type).toBe('bulletList');
    });

    test('only detects user story blocks with As a/I want/so that format', () => {
        const description = fence(null, [
            'Given I am logged in',
            'When I visit the dashboard',
            'Then I see my widgets'
        ]);

        const ticket = new JiraTicket({ title: 't', description });
        const adf = ticket.toADF();

        // BDD-only blocks should not be detected as user stories anymore
        // They should remain as regular code blocks in the description
        expect(adf.content.length).toBe(1);
        expect(adf.content[0].type).toBe('codeBlock');
    });

    test('handles multiple user stories: explicit title and fallback numbering', () => {
        const description = [
            fence('First story title', [
                'As a user, I want feature A, so that I benefit X.',
            ]),
            '',
            fence(null, [
                'As a admin, I want feature B, so that I can manage users.'
            ])
        ].join('\n');

        const ticket = new JiraTicket({ title: 't', description });
        const adf = ticket.toADF();

        expect(adf.content.length).toBe(4);

        const title1 = adf.content[0];
        const title2 = adf.content[2];
        expect(title1.content?.[0]?.text).toBe('User Story');
        expect(title1.content?.[0]?.marks?.[0]?.type).toBe('strong');
        expect(title2.content?.[0]?.text).toBe('User Story 2');
        expect(title2.content?.[0]?.marks?.[0]?.type).toBe('strong');
        
        expect(adf.content[1].type).toBe('bulletList');
        expect(adf.content[3].type).toBe('bulletList');
    });

    test('non-user-story fenced code blocks are preserved as-is without inserting title nodes', () => {
        const description = [
            'Intro paragraph before code.',
            '```json',
            '{"a":1}',
            '```',
            '',
            'Conclusion paragraph after code.'
        ].join('\n');

        const ticket = new JiraTicket({ title: 't', description });
        const adf = ticket.toADF();

        const types = adf.content.map(n => n.type);
        expect(types).toEqual(['paragraph', 'codeBlock', 'paragraph']);
        const firstParaText = (adf.content[0].content || []).map((n: any) => n.text || '').join('');
        expect(firstParaText).toContain('Intro paragraph before code');
        expect(adf.content[1].type).toBe('codeBlock');
        const lastParaText = (adf.content[2].content || []).map((n: any) => n.text || '').join('');
        expect(lastParaText).toContain('Conclusion paragraph after code');
    });
});


